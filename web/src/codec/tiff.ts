/** Baseline TIFF 6.0 writer: RGB 8/16-bit integer or 32-bit float, deflate with predictor, ICC and EXIF. */
import { type Bytes, concat, deflate, inflate, view } from './bytes';
import { type Exif, type ExifEntry, layoutExif } from './exif';

export async function encodeTIFF(data: Uint8ClampedArray | Uint16Array | Float32Array, w: number, h: number, icc: Uint8Array | null, exif: Exif, onProgress?: (f: number) => void): Promise<Bytes> {
  const depth = data.BYTES_PER_ELEMENT, float = data instanceof Float32Array, n = w * 3, rows = Math.max(1, Math.ceil(262144 / (n * depth))), strips: Bytes[] = [];
  for (let y = 0; y < h; y += rows) {
    const c = Math.min(rows, h - y), cut = data.slice(y * n, (y + c) * n), part = cut instanceof Uint8ClampedArray ? new Uint8Array(cut.buffer) : cut; // plain bytes wrap instead of clamping
    let bytes = new Uint8Array(part.buffer, part.byteOffset, part.byteLength);
    if (float) bytes = floatPredictor(bytes, n, c);
    else for (let l = 0; l < c; l++) for (let i = (l + 1) * n - 1; i >= l * n + 3; i--) part[i] -= part[i - 3];
    strips.push(await deflate(bytes));
    onProgress?.((y + c) / h);
  }
  const short = (...v: number[]): ExifEntry => ({ type: 3, value: v }), long = (...v: number[]): ExifEntry => ({ type: 4, value: v });
  const start = 8 + strips.reduce((a, s) => a + s.length + (s.length & 1), 0), offsets: number[] = [];
  let o = 8;
  for (const s of strips) { offsets.push(o); o += s.length + (s.length & 1); }
  const tags = new Map<number, ExifEntry>([
    [0x100, long(w)], [0x101, long(h)], [0x102, short(depth * 8, depth * 8, depth * 8)], [0x103, short(8)], [0x106, short(2)], [0x111, long(...offsets)], [0x115, short(3)],
    [0x116, long(rows)], [0x117, long(...strips.map((s) => s.length))], [0x11c, short(1)], [0x13d, short(float ? 3 : 2)], [0x153, short(...Array(3).fill(float ? 3 : 1))],
  ]);
  if (icc) tags.set(0x8773, { type: 7, value: icc });
  const { bytes } = layoutExif({ ...exif, image: new Map([...exif.image, ...tags]) }, start);
  return concat([0x49, 0x49, 42, 0, start & 255, (start >> 8) & 255, (start >> 16) & 255, (start >>> 24) & 255], ...strips.flatMap((s) => (s.length & 1 ? [s, [0]] : [s])), bytes);
}
/** Technical Note 3 predictor: byte planes, most significant first, then horizontal differencing. */
function floatPredictor(b: Bytes, n: number, rows: number): Bytes {
  const out = new Uint8Array(b.length);
  for (let y = 0; y < rows; y++) {
    const o = y * n * 4;
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) out[o + k * n + i] = b[o + i * 4 + 3 - k];
    for (let i = n * 4 - 1; i >= 3; i--) out[o + i] -= out[o + i - 3];
  }
  return out;
}

export interface PlainTIFF { width: number; height: number; bits: 8 | 16 | 32; float: boolean; samples: number; grey: boolean; data: Uint8Array | Uint16Array | Float32Array }
/** Reads chunky grey/RGB(A) strips or tiles that are stored raw or deflated. Returns null for anything else. */
export async function decodePlainTIFF(b: Uint8Array): Promise<PlainTIFF | null> {
  const d = view(b), le = b[0] === 0x49;
  if (d.getUint16(2, le) !== 42) return null;
  const pages: Map<number, number[]>[] = [];
  for (let at = d.getUint32(4, le); at && at + 2 < b.length && pages.length < 32;) {
    const n = d.getUint16(at, le), tags = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const p = at + 2 + i * 12, type = d.getUint16(p + 2, le), count = d.getUint32(p + 4, le), size = { 1: 1, 3: 2, 4: 4 }[type];
      if (!size) continue;
      const o = size * count <= 4 ? p + 8 : d.getUint32(p + 8, le);
      if (count > 1 << 22 || o + size * count > b.length) continue;
      tags.set(d.getUint16(p, le), Array.from({ length: count }, (_, k) => (size === 1 ? b[o + k] : size === 2 ? d.getUint16(o + k * 2, le) : d.getUint32(o + k * 4, le))));
    }
    pages.push(tags);
    at = d.getUint32(at + 2 + n * 12, le);
  }
  const one = (t: Map<number, number[]>, k: number, v: number) => t.get(k)?.[0] ?? v, area = (t: Map<number, number[]>) => one(t, 0x100, 0) * one(t, 0x101, 0);
  const t = pages.sort((x, y) => area(y) - area(x))[0];
  if (!t || !area(t)) return null;
  const w = one(t, 0x100, 0), h = one(t, 0x101, 0), bits = one(t, 0x102, 1), comp = one(t, 0x103, 1), photo = one(t, 0x106, -1), n = one(t, 0x115, 1), pred = one(t, 0x13d, 1), float = one(t, 0x153, 1) === 3;
  if (![1, 8, 32946].includes(comp) || ![8, 16, 32].includes(bits) || (float && bits !== 32) || (!float && bits === 32) || one(t, 0x11c, 1) !== 1 || !((photo === 2 && n >= 3) || photo === 1)) return null;
  const tiled = t.has(0x142), bw = tiled ? one(t, 0x142, w) : w, bh = tiled ? one(t, 0x143, h) : Math.min(one(t, 0x116, h), h), offs = t.get(tiled ? 0x144 : 0x111), lens = t.get(tiled ? 0x145 : 0x117);
  if (!offs || !lens) return null;
  const size = bits / 8, row = bw * n, out = float ? new Float32Array(w * h * n) : bits === 16 ? new Uint16Array(w * h * n) : new Uint8Array(w * h * n), across = Math.ceil(w / bw);
  for (let i = 0; i < offs.length; i++) {
    const x0 = (i % across) * bw, y0 = Math.floor(i / across) * bh, src = b.subarray(offs[i], offs[i] + lens[i]), raw = comp === 1 ? src.slice() : await inflate(src), v = view(raw);
    const rows = Math.min(bh, h - y0), cols = Math.min(bw, w - x0) * n;
    if (raw.length < rows * row * size) return null;
    const line = float ? new Float32Array(row) : bits === 16 ? new Uint16Array(row) : new Uint8Array(row), plane = new Uint8Array(4), pv = view(plane);
    for (let y = 0; y < rows; y++) {
      const o = y * row * size;
      if (pred === 3) {
        for (let k = n; k < row * 4; k++) raw[o + k] += raw[o + k - n];
        for (let k = 0; k < row; k++) { for (let q = 0; q < 4; q++) plane[q] = raw[o + q * row + k]; line[k] = pv.getFloat32(0); }
      } else {
        for (let k = 0; k < row; k++) line[k] = size === 1 ? raw[o + k] : size === 2 ? v.getUint16(o + k * 2, le) : v.getFloat32(o + k * 4, le);
        if (pred === 2) { if (float) return null; for (let k = n; k < row; k++) line[k] += line[k - n]; }
      }
      out.set(line.subarray(0, cols), ((y0 + y) * w + x0) * n);
    }
  }
  return { width: w, height: h, bits: bits as 8 | 16 | 32, float, samples: n, grey: photo === 1, data: out };
}
