/** OpenEXR 2.0 scanline writer: half or float RGB, ZIP compression, scene-linear with chromaticities. */
import { type Bytes, ascii, concat, deflate, u32le, view } from './bytes';

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export function toHalf(v: number): number {
  f32[0] = v;
  const x = u32[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff;
  if (e >= 31) return s | (((x >>> 23) & 255) === 255 && m ? 0x7e00 : 0x7bff);
  if (e <= 0) { if (e < -10) return s; const k = (m | 0x800000) >> (1 - e); return s | ((k + 0x1000) >> 13); }
  return s | Math.min((e << 10) + ((m + 0x1000) >> 13), 0x7bff);
}
export async function encodeEXR(data: Float32Array, w: number, h: number, chroma: number[], half: boolean, onProgress?: (f: number) => void): Promise<Bytes> {
  const floats = (...v: number[]) => new Uint8Array(Float32Array.from(v).buffer), size = half ? 2 : 4;
  const attr = (name: string, type: string, v: Uint8Array | number[]) => concat(ascii(name), [0], ascii(type), [0], u32le(v.length), v);
  const box = concat(u32le(0), u32le(0), u32le(w - 1), u32le(h - 1));
  const channels = concat(...['B', 'G', 'R'].flatMap((c) => [ascii(c), [0], u32le(half ? 1 : 2), [0, 0, 0, 0], u32le(1), u32le(1)]), [0]);
  const head = concat([0x76, 0x2f, 0x31, 0x01], u32le(2), attr('channels', 'chlist', channels), attr('chromaticities', 'chromaticities', floats(...chroma)), attr('compression', 'compression', [3]),
    attr('dataWindow', 'box2i', box), attr('displayWindow', 'box2i', box), attr('lineOrder', 'lineOrder', [0]), attr('pixelAspectRatio', 'float', floats(1)),
    attr('screenWindowCenter', 'v2f', floats(0, 0)), attr('screenWindowWidth', 'float', floats(1)), attr('software', 'string', ascii('SOLBE Web')), [0]);
  const blocks = Math.ceil(h / 16), table = new Uint8Array(blocks * 8), t = view(table), parts: Bytes[] = [];
  let off = head.length + table.length;
  for (let b = 0; b < blocks; b++) {
    const y0 = b * 16, rows = Math.min(16, h - y0), raw = new Uint8Array(rows * w * 3 * size), d = view(raw);
    let o = 0;
    for (let y = y0; y < y0 + rows; y++) for (let c = 2; c >= 0; c--) for (let x = 0; x < w; x++, o += size) {
      const v = data[(y * w + x) * 3 + c];
      if (half) d.setUint16(o, toHalf(v), true); else d.setFloat32(o, v, true);
    }
    // Interleave odd/even bytes, then delta-encode, as the ZIP scheme requires.
    const re = new Uint8Array(raw.length), mid = (raw.length + 1) >> 1;
    for (let i = 0; i < raw.length; i++) re[(i & 1 ? mid : 0) + (i >> 1)] = raw[i];
    for (let i = re.length - 1; i > 0; i--) re[i] = (re[i] - re[i - 1] + 384) & 255;
    const z = await deflate(re), body = z.length < raw.length ? z : raw;
    t.setUint32(b * 8, off >>> 0, true); t.setUint32(b * 8 + 4, Math.floor(off / 2 ** 32), true);
    parts.push(concat(u32le(y0), u32le(body.length), body)); off += 8 + body.length;
    if (b % 8 === 0) onProgress?.(b / blocks);
  }
  return concat(head, table, ...parts);
}
