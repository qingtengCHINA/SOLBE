/** Minimal EXIF reader/writer. Unknown and vendor-private tags are dropped on export. */
import { type Bytes, ascii, concat, view } from './bytes';

export type Rational = [number, number];
export type ExifValue = string | number[] | Rational[] | Uint8Array;
export interface ExifEntry { type: number; value: ExifValue }
export interface Exif { image: Map<number, ExifEntry>; photo: Map<number, ExifEntry>; gps: Map<number, ExifEntry> }
const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

/** Parses a TIFF-structured block starting at byte 0. */
export function parseExif(b: Uint8Array): Exif | null {
  if (b.length < 12) return null;
  const d = view(b), le = b[0] === 0x49;
  if (!le && b[0] !== 0x4d) return null;
  const read = (off: number): Map<number, ExifEntry> => {
    const out = new Map<number, ExifEntry>();
    if (off < 8 || off + 2 > b.length) return out;
    const n = d.getUint16(off, le);
    for (let i = 0; i < n && off + 14 + i * 12 <= b.length; i++) {
      const p = off + 2 + i * 12, tag = d.getUint16(p, le), type = d.getUint16(p + 2, le), count = d.getUint32(p + 4, le), size = (SIZE[type] ?? 0) * count;
      if (!size || size > 65536) continue;
      const o = size <= 4 ? p + 8 : d.getUint32(p + 8, le);
      if (o + size > b.length) continue;
      let value: ExifValue;
      if (type === 2) value = String.fromCharCode(...b.subarray(o, o + count)).replace(/\0.*$/s, '');
      else if (type === 5 || type === 10) value = Array.from({ length: count }, (_, k): Rational => (type === 5 ? [d.getUint32(o + k * 8, le), d.getUint32(o + k * 8 + 4, le)] : [d.getInt32(o + k * 8, le), d.getInt32(o + k * 8 + 4, le)]));
      else if (type === 3 || type === 4 || type === 9 || type === 8) value = Array.from({ length: count }, (_, k) => (type === 3 ? d.getUint16(o + k * 2, le) : type === 8 ? d.getInt16(o + k * 2, le) : type === 4 ? d.getUint32(o + k * 4, le) : d.getInt32(o + k * 4, le)));
      else value = b.slice(o, o + size);
      out.set(tag, { type, value });
    }
    return out;
  };
  const image = read(d.getUint32(4, le)), at = (t: number) => { const v = image.get(t)?.value; return Array.isArray(v) ? read(v[0] as number) : new Map<number, ExifEntry>(); };
  return { image, photo: at(0x8769), gps: at(0x8825) };
}

export const TAG = { Make: 0x10f, Model: 0x110, Orientation: 0x112, XRes: 0x11a, YRes: 0x11b, ResUnit: 0x128, Software: 0x131, DateTime: 0x132, Artist: 0x13b, Copyright: 0x8298, Exposure: 0x829a, FNumber: 0x829d, ISO: 0x8827, Original: 0x9003, Focal: 0x920a, Focal35: 0xa405, Lens: 0xa434, LensMake: 0xa433, ColorSpace: 0xa001, W: 0xa002, H: 0xa003 };
const IMAGE_KEEP = [0x10e, TAG.Make, TAG.Model, TAG.Artist, TAG.Copyright];
const PHOTO_KEEP = [TAG.Exposure, TAG.FNumber, 0x8822, TAG.ISO, 0x8830, 0x9000, TAG.Original, 0x9004, 0x9010, 0x9011, 0x9012, 0x9201, 0x9202, 0x9203, 0x9204, 0x9205, 0x9207, 0x9208, 0x9209, TAG.Focal, 0x9291, 0x9292, 0xa402, 0xa403, 0xa404, TAG.Focal35, 0xa406, 0xa432, TAG.LensMake, TAG.Lens];

export interface ExifOptions { width: number; height: number; sRGB: boolean; keep: boolean; gps: boolean; now?: Date }
const stamp = (d: Date) => { const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}:${p(d.getMonth() + 1)}:${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
/** Entries for an exported file: chosen source tags plus fresh size, software, orientation and date. */
export function exportExif(src: Exif | null, o: ExifOptions): Exif {
  const pick = (m: Map<number, ExifEntry> | undefined, keys: number[]) => new Map([...(m ?? [])].filter(([k]) => keys.includes(k)));
  const image = pick(o.keep ? src?.image : undefined, IMAGE_KEEP), photo = pick(o.keep ? src?.photo : undefined, PHOTO_KEEP);
  image.set(TAG.Orientation, { type: 3, value: [1] }); image.set(TAG.Software, { type: 2, value: 'SOLBE Web' }); image.set(TAG.DateTime, { type: 2, value: stamp(o.now ?? new Date()) });
  image.set(TAG.XRes, { type: 5, value: [[300, 1]] }); image.set(TAG.YRes, { type: 5, value: [[300, 1]] }); image.set(TAG.ResUnit, { type: 3, value: [2] });
  photo.set(0x9000, { type: 7, value: ascii('0232') });
  photo.set(TAG.ColorSpace, { type: 3, value: [o.sRGB ? 1 : 65535] }); photo.set(TAG.W, { type: 4, value: [o.width] }); photo.set(TAG.H, { type: 4, value: [o.height] });
  return { image, photo, gps: o.keep && o.gps ? new Map(src?.gps) : new Map() };
}

export function entryBytes({ type, value }: ExifEntry): { count: number; data: Uint8Array } {
  if (typeof value === 'string') { const d = concat(ascii(value), [0]); return { count: d.length, data: d }; }
  if (value instanceof Uint8Array) return { count: value.length / SIZE[type], data: value };
  const pair = type === 5 || type === 10, out = new Uint8Array(value.length * SIZE[type]), d = view(out);
  value.forEach((v, i) => {
    if (pair) { d.setUint32(i * 8, (v as Rational)[0] >>> 0, true); d.setUint32(i * 8 + 4, (v as Rational)[1] >>> 0, true); }
    else if (SIZE[type] === 2) d.setUint16(i * 2, (v as number) & 65535, true);
    else if (SIZE[type] === 1) d.setUint8(i, v as number); else d.setUint32(i * 4, (v as number) >>> 0, true);
  });
  return { count: value.length, data: out };
}
/** Serializes one little-endian IFD placed at `at`; returns directory and overflow data together. */
export function writeIFD(entries: Map<number, ExifEntry>, at: number): Bytes {
  const keys = [...entries.keys()].sort((a, b) => a - b), dir = new Uint8Array(2 + keys.length * 12 + 4), d = view(dir), extra: Uint8Array[] = [];
  let off = at + dir.length;
  d.setUint16(0, keys.length, true);
  keys.forEach((k, i) => {
    const e = entries.get(k)!, { count, data } = entryBytes(e), p = 2 + i * 12;
    d.setUint16(p, k, true); d.setUint16(p + 2, e.type, true); d.setUint32(p + 4, count, true);
    if (data.length <= 4) dir.set(data, p + 8);
    else { d.setUint32(p + 8, off, true); extra.push(data); off += data.length; if (data.length & 1) { extra.push(new Uint8Array(1)); off++; } }
  });
  return concat(dir, ...extra);
}
/** Lays out image, photo and GPS directories from `base`; pointers in the image directory are filled in. */
export function layoutExif(x: Exif, base: number): { bytes: Bytes; image: Map<number, ExifEntry> } {
  const image = new Map(x.image);
  image.set(0x8769, { type: 4, value: [0] });
  if (x.gps.size) image.set(0x8825, { type: 4, value: [0] });
  const n = writeIFD(image, base).length, photo = writeIFD(x.photo, base + n);
  image.set(0x8769, { type: 4, value: [base + n] });
  const gps = x.gps.size ? writeIFD(x.gps, base + n + photo.length) : new Uint8Array(0);
  if (x.gps.size) image.set(0x8825, { type: 4, value: [base + n + photo.length] });
  return { bytes: concat(writeIFD(image, base), photo, gps), image };
}
export const exifBlock = (x: Exif): Bytes => concat([0x49, 0x49, 42, 0, 8, 0, 0, 0], layoutExif(x, 8).bytes);

/** Human-readable shooting data. */
export function summary(x: Exif | null) {
  if (!x) return null;
  const s = (m: Map<number, ExifEntry>, t: number) => { const v = m.get(t)?.value; return typeof v === 'string' ? v.trim() : ''; };
  const n = (m: Map<number, ExifEntry>, t: number) => { const v = m.get(t)?.value; if (!Array.isArray(v)) return 0; const a = v[0]; return Array.isArray(a) ? (a[1] ? a[0] / a[1] : 0) : (a ?? 0); };
  return {
    make: s(x.image, TAG.Make), model: s(x.image, TAG.Model), lens: s(x.photo, TAG.Lens), date: s(x.photo, TAG.Original) || s(x.image, TAG.DateTime),
    exposure: n(x.photo, TAG.Exposure), aperture: n(x.photo, TAG.FNumber), iso: n(x.photo, TAG.ISO), focal: n(x.photo, TAG.Focal), focal35: n(x.photo, TAG.Focal35), gps: x.gps.size > 0,
  };
}
export type ExifSummary = NonNullable<ReturnType<typeof summary>>;
