/** Adds colour profiles and EXIF to encoder output, and finds them in incoming files. */
import { type Bytes, ascii, concat, text, u16be, u32be, u32le, view } from './bytes';

/* ---------- JPEG ---------- */
const segment = (marker: number, d: Uint8Array) => concat([0xff, marker], u16be(d.length + 2), d);
export function tagJPEG(jpeg: Uint8Array, icc: Uint8Array | null, exif: Uint8Array | null): Bytes {
  let p = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) p += 2 + ((jpeg[4] << 8) | jpeg[5]);
  const parts: Uint8Array[] = [jpeg.subarray(0, p)];
  if (exif && exif.length < 65500) parts.push(segment(0xe1, concat(ascii('Exif\0\0'), exif)));
  if (icc) {
    const n = Math.ceil(icc.length / 65519);
    for (let i = 0; i < n; i++) parts.push(segment(0xe2, concat(ascii('ICC_PROFILE\0'), [i + 1, n], icc.subarray(i * 65519, (i + 1) * 65519))));
  }
  return concat(...parts, jpeg.subarray(p));
}
export interface Embedded { icc: Uint8Array | null; exif: Uint8Array | null; nclx: number[] | null; components: number }
const none = (): Embedded => ({ icc: null, exif: null, nclx: null, components: 3 });
export function readJPEG(b: Uint8Array): Embedded {
  const o = none(), icc: Uint8Array[] = [];
  for (let p = 2; p + 4 < b.length && b[p] === 0xff;) {
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xda || m === 0xd9) break;
    const n = (b[p + 2] << 8) | b[p + 3], d = b.subarray(p + 4, p + 2 + n);
    if (m === 0xe1 && text(d, 0, 4) === 'Exif' && !o.exif) o.exif = d.subarray(6);
    else if (m === 0xe2 && text(d, 0, 11) === 'ICC_PROFILE') icc[d[12]] = d.subarray(14);
    else if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) o.components = d[5];
    p += 2 + n;
  }
  if (icc.length) o.icc = concat(...icc.filter(Boolean));
  return o;
}

/* ---------- WebP ---------- */
const riff = (id: string, d: Uint8Array) => concat(ascii(id), u32le(d.length), d, d.length & 1 ? [0] : []);
export function tagWebP(webp: Uint8Array, w: number, h: number, icc: Uint8Array | null, exif: Uint8Array | null): Bytes {
  const u24 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
  let image = webp.subarray(12);
  if (text(image, 0, 4) === 'VP8X') image = image.subarray(18);
  const body = concat(ascii('WEBP'), riff('VP8X', concat([(icc ? 0x20 : 0) | (exif ? 8 : 0), 0, 0, 0], u24(w - 1), u24(h - 1))), icc ? riff('ICCP', icc) : [], image, exif ? riff('EXIF', exif) : []);
  return concat(ascii('RIFF'), u32le(body.length), body);
}
export function readWebP(b: Uint8Array): Embedded {
  const o = none(), d = view(b);
  for (let p = 12; p + 8 <= b.length;) {
    const id = text(b, p, 4), n = d.getUint32(p + 4, true), body = b.subarray(p + 8, p + 8 + n);
    if (id === 'ICCP') o.icc = body; else if (id === 'EXIF') o.exif = text(body, 0, 4) === 'Exif' ? body.subarray(6) : body;
    p += 8 + n + (n & 1);
  }
  return o;
}

/* ---------- ISO base media (AVIF, HEIC) and JPEG XL ---------- */
/** CICP code points: primaries and transfer. */
export const CICP: Record<string, [number, number]> = { sRGB: [1, 13], 'Display P3': [12, 13], 'ITU-R BT.2020': [9, 14] };
const indexOf = (b: Uint8Array, s: string, from: number, to: number) => {
  const k = ascii(s);
  outer: for (let i = from; i < to - k.length; i++) { for (let j = 0; j < k.length; j++) if (b[i + j] !== k[j]) continue outer; return i; }
  return -1;
};
export function retagAVIF(avif: Uint8Array, space: string): Bytes {
  const b = concat(avif), p = indexOf(b, 'colrnclx', 0, Math.min(b.length, 65536)), c = CICP[space];
  if (p < 0 || !c) throw new Error('avif-colour');
  b.set([...u16be(c[0]), ...u16be(c[1])], p + 8);
  return b;
}
export function readISO(b: Uint8Array): Embedded & { depth: number } {
  const o = { ...none(), depth: 8 }, end = Math.min(b.length, 1 << 20), d = view(b);
  const c = indexOf(b, 'colrprof', 0, end) >= 0 ? indexOf(b, 'colrprof', 0, end) : indexOf(b, 'colrrICC', 0, end);
  if (c >= 0) o.icc = b.subarray(c + 8, c - 4 + d.getUint32(c - 4));
  const n = indexOf(b, 'colrnclx', 0, end);
  if (n >= 0) o.nclx = [d.getUint16(n + 8), d.getUint16(n + 10), d.getUint16(n + 12), b[n + 14] >> 7];
  const a = indexOf(b, 'av1C', 0, end);
  if (a >= 0) o.depth = b[a + 6] & 0x40 ? (b[a + 6] & 0x20 ? 12 : 10) : 8;
  // EXIF payloads start with a TIFF header; the item table is not walked.
  const whole = indexOf(b, 'Exif\0\0', 0, b.length);
  if (whole >= 0 && (b[whole + 6] === 0x49 || b[whole + 6] === 0x4d)) o.exif = b.subarray(whole + 6, Math.min(b.length, whole + 65536 * 2));
  return o;
}
const box = (id: string, ...d: (Uint8Array | number[])[]) => { const body = concat(...d); return concat(u32be(body.length + 8), ascii(id), body); };
export function wrapJXL(code: Uint8Array, exif: Uint8Array | null): Bytes {
  if (!exif || code[0] !== 0xff) return concat(code);
  return concat(box('JXL ', [0x0d, 0x0a, 0x87, 0x0a]), box('ftyp', ascii('jxl '), u32be(0), ascii('jxl ')), box('Exif', u32be(0), exif), box('jxlc', code));
}
