/** PNG writer (8/16-bit RGB) and a reader for files browsers would reduce to 8 bits. */
import { type Bytes, ascii, concat, crc32, deflate, inflate, text, u32be, view } from './bytes';

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const chunk = (type: string, data: Uint8Array): Bytes => { const t = ascii(type); return concat(u32be(data.length), t, data, u32be(crc32(t, data))); };

/** Filters scanlines (minimum sum of absolute differences) and streams them into the native deflater. */
function filtered(data: Uint8ClampedArray | Uint8Array | Uint16Array, w: number, h: number): ReadableStream<Uint8Array> {
  const deep = data instanceof Uint16Array, bpp = deep ? 6 : 3, row = w * bpp, n = w * 3;
  let y = 0, prev = new Uint8Array(row), cur = new Uint8Array(row);
  const cand = [0, 1, 2, 3, 4].map(() => new Uint8Array(row));
  return new ReadableStream({
    pull(c) {
      const lines = Math.min(64, h - y), out = new Uint8Array(lines * (row + 1));
      for (let l = 0; l < lines; l++, y++) {
        const s = y * n;
        if (deep) for (let i = 0, o = 0; i < n; i++, o += 2) { const v = data[s + i]; cur[o] = v >> 8; cur[o + 1] = v & 255; } else cur.set(data.subarray(s, s + n));
        const sum = [0, 0, 0, 0, 0];
        for (let i = 0; i < row; i++) {
          const x = cur[i], a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], q = i >= bpp ? prev[i - bpp] : 0;
          const p = a + b - q, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - q), pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : q;
          let v = x; cand[0][i] = v; sum[0] += v < 128 ? v : 256 - v;
          v = (x - a) & 255; cand[1][i] = v; sum[1] += v < 128 ? v : 256 - v;
          v = (x - b) & 255; cand[2][i] = v; sum[2] += v < 128 ? v : 256 - v;
          v = (x - ((a + b) >> 1)) & 255; cand[3][i] = v; sum[3] += v < 128 ? v : 256 - v;
          v = (x - pr) & 255; cand[4][i] = v; sum[4] += v < 128 ? v : 256 - v;
        }
        const f = sum.indexOf(Math.min(...sum));
        out[l * (row + 1)] = f; out.set(cand[f], l * (row + 1) + 1);
        [prev, cur] = [cur, prev];
      }
      c.enqueue(out);
      if (y >= h) c.close();
    },
  });
}
export async function encodePNG(data: Uint8ClampedArray | Uint8Array | Uint16Array, w: number, h: number, icc: Uint8Array | null, exif: Uint8Array | null): Promise<Bytes> {
  const parts: Uint8Array[] = [Uint8Array.from(SIG), chunk('IHDR', concat(u32be(w), u32be(h), [data instanceof Uint16Array ? 16 : 8, 2, 0, 0, 0]))];
  if (icc) parts.push(chunk('iCCP', concat(ascii('ICC'), [0, 0], await deflate(icc))));
  if (exif) parts.push(chunk('eXIf', exif));
  parts.push(chunk('IDAT', await deflate(filtered(data, w, h))), chunk('IEND', new Uint8Array(0)));
  return concat(...parts);
}

export interface PNGInfo { width: number; height: number; depth: number; type: number; interlaced: boolean; icc: Uint8Array | null; exif: Uint8Array | null; srgb: boolean; gamma: number; idat: Uint8Array[]; trns: Uint8Array | null; cicp: number[] | null }
export async function readPNGInfo(b: Uint8Array): Promise<PNGInfo> {
  const d = view(b), o: PNGInfo = { width: 0, height: 0, depth: 8, type: 2, interlaced: false, icc: null, exif: null, srgb: false, gamma: 0, idat: [], trns: null, cicp: null };
  for (let p = 8; p + 12 <= b.length;) {
    const n = d.getUint32(p), t = text(b, p + 4, 4), body = b.subarray(p + 8, p + 8 + n);
    if (t === 'IHDR') { o.width = d.getUint32(p + 8); o.height = d.getUint32(p + 12); o.depth = b[p + 16]; o.type = b[p + 17]; o.interlaced = b[p + 20] !== 0; }
    else if (t === 'iCCP') { try { o.icc = await inflate(body.subarray(body.indexOf(0) + 2)); } catch { /* damaged profile: treated as untagged */ } }
    else if (t === 'eXIf') o.exif = body; else if (t === 'sRGB') o.srgb = true; else if (t === 'gAMA') o.gamma = view(body).getUint32(0) / 1e5;
    else if (t === 'cICP') o.cicp = [...body]; else if (t === 'tRNS') o.trns = body; else if (t === 'IDAT') o.idat.push(body); else if (t === 'IEND') break;
    p += 12 + n;
  }
  return o;
}
/** Decodes non-interlaced 16-bit grey/RGB(A) into RGB, compositing alpha over white. */
export async function decodePNG16(o: PNGInfo): Promise<Uint16Array> {
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[o.type]!, bpp = ch * 2, row = o.width * bpp, raw = await inflate(concat(...o.idat)), out = new Uint16Array(o.width * o.height * 3);
  if (raw.length < o.height * (row + 1)) throw new Error('truncated');
  let prev = new Uint8Array(row);
  for (let y = 0; y < o.height; y++) {
    const s = y * (row + 1), f = raw[s], c = raw.subarray(s + 1, s + 1 + row);
    for (let i = 0; i < row; i++) {
      const a = i >= bpp ? c[i - bpp] : 0, b = prev[i], q = i >= bpp ? prev[i - bpp] : 0;
      if (f === 1) c[i] += a; else if (f === 2) c[i] += b; else if (f === 3) c[i] += (a + b) >> 1;
      else if (f === 4) { const p = a + b - q, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - q); c[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : q; }
    }
    for (let x = 0; x < o.width; x++) {
      const p = x * bpp, v = (k: number) => (c[p + k * 2] << 8) | c[p + k * 2 + 1], g = ch < 3, al = ch === 4 ? v(3) / 65535 : ch === 2 ? v(1) / 65535 : 1;
      for (let k = 0; k < 3; k++) out[(y * o.width + x) * 3 + k] = Math.round(v(g ? 0 : k) * al + 65535 * (1 - al));
    }
    prev = c;
  }
  return out;
}
