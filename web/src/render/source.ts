/** Decoded pictures in their native encoding, plus the geometry that maps a rendered frame back to them. */
import { type M3, clamp } from '../engine/math';
import { type Recipe, cropRect } from '../engine/params';

export type Samples = Uint8Array | Uint8ClampedArray | Uint16Array | Float32Array;
export interface SourceImage {
  width: number; height: number; channels: 3 | 4;
  data: Samples;
  /** Linear source RGB → linear ProPhoto RGB (D50). */
  toWorking: M3;
  /** Decoding curve per channel: 256 or 65536 entries of RGB, or null when samples are already linear floats. */
  curve: Float32Array | null;
  /** EXIF orientation still to be applied (1 = none). */
  orientation: number;
}

export const curveSize = (d: Samples) => (d instanceof Uint16Array || d instanceof Float32Array ? 65536 : 256);
export function sampleCurve(size: number, f: (v: number, c: number) => number): Float32Array {
  const t = new Float32Array(size * 3);
  for (let i = 0; i < size; i++) for (let c = 0; c < 3; c++) t[i * 3 + c] = f(i / (size - 1), c);
  return t;
}

/** Affine map with a signed-permutation matrix: s = [a b; c d]·p + [e f]. */
export type Affine = [number, number, number, number, number, number];
const EXIF: Record<number, (w: number, h: number) => Affine> = {
  1: () => [1, 0, 0, 1, 0, 0], 2: (w) => [-1, 0, 0, 1, w - 1, 0], 3: (w, h) => [-1, 0, 0, -1, w - 1, h - 1], 4: (_, h) => [1, 0, 0, -1, 0, h - 1],
  5: () => [0, 1, 1, 0, 0, 0], 6: (_, h) => [0, 1, -1, 0, 0, h - 1], 7: (w, h) => [0, -1, -1, 0, w - 1, h - 1], 8: (w) => [0, -1, 1, 0, w - 1, 0],
};
const compose = (A: Affine, B: Affine): Affine => [
  A[0] * B[0] + A[1] * B[2], A[0] * B[1] + A[1] * B[3], A[2] * B[0] + A[3] * B[2], A[2] * B[1] + A[3] * B[3],
  A[0] * B[4] + A[1] * B[5] + A[4], A[2] * B[4] + A[3] * B[5] + A[5],
];

export interface Geometry { width: number; height: number; map: Affine }
/** Frame size and frame-pixel → source-pixel map for EXIF orientation, flip, rotation and film crop. */
export function geometry(w: number, h: number, orientation: number, frame: Recipe['frame']): Geometry {
  let m = (EXIF[orientation] ?? EXIF[1])(w, h);
  let W = orientation >= 5 ? h : w, H = orientation >= 5 ? w : h;
  if (frame.flip) m = compose(m, EXIF[2](W, H));
  const turn = { 0: 1, 90: 6, 180: 3, 270: 8 }[frame.rotate];
  m = compose(m, EXIF[turn](W, H));
  if (turn >= 5) [W, H] = [H, W];
  const c = cropRect(frame.aspect, W, H);
  return { width: c.w, height: c.h, map: compose(m, [1, 0, 0, 1, c.x, c.y]) };
}
/** Source rectangle covered by a frame rectangle. */
export function coveredRect(m: Affine, x: number, y: number, w: number, h: number) {
  const ax = m[0] * x + m[1] * y + m[4], ay = m[2] * x + m[3] * y + m[5];
  const bx = m[0] * (x + w - 1) + m[1] * (y + h - 1) + m[4], by = m[2] * (x + w - 1) + m[3] * (y + h - 1) + m[5];
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx) + 1, h: Math.abs(ay - by) + 1 };
}

/** Area-averaged reduction in linear light. */
export function reduce(src: SourceImage, longEdge: number): SourceImage {
  const { width: w, height: h, channels: n, data, curve } = src, k = Math.min(1, longEdge / Math.max(w, h));
  if (k === 1) return src;
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)), out = new Float32Array(W * H * 3), line = new Float32Array(W * 3);
  const float = data instanceof Float32Array, sx = W / w, sy = H / h, m = src.toWorking;
  // Horizontal coverage of every source column, split over at most two target columns.
  const x0 = new Int32Array(w), a0 = new Float32Array(w), a1 = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const l = x * sx, r = l + sx, i = Math.min(Math.floor(l), W - 1), split = Math.min(r, i + 1);
    x0[x] = i * 3; a0[x] = split - l; a1[x] = i + 1 < W ? Math.max(r - split, 0) : 0;
  }
  for (let y = 0; y < h; y++) {
    line.fill(0);
    let p = y * w * n;
    for (let x = 0; x < w; x++, p += n) {
      let r: number, g: number, b: number;
      if (curve) {
        if (float) { r = curveAt(curve, data[p], 0); g = curveAt(curve, data[p + 1], 1); b = curveAt(curve, data[p + 2], 2); }
        else { r = curve[data[p] * 3]; g = curve[data[p + 1] * 3 + 1]; b = curve[data[p + 2] * 3 + 2]; }
      } else { r = data[p]; g = data[p + 1]; b = data[p + 2]; }
      const o = x0[x], u = a0[x], v = a1[x];
      line[o] += r * u; line[o + 1] += g * u; line[o + 2] += b * u;
      if (v > 0) { line[o + 3] += r * v; line[o + 4] += g * v; line[o + 5] += b * v; }
    }
    const t = y * sy, b = t + sy, j = Math.min(Math.floor(t), H - 1), split = Math.min(b, j + 1), u = split - t, v = j + 1 < H ? Math.max(b - split, 0) : 0;
    for (let i = 0, o = j * W * 3; i < W * 3; i++) { out[o + i] += line[i] * u; if (v > 0) out[o + W * 3 + i] += line[i] * v; }
  }
  for (let i = 0; i < out.length; i += 3) {
    const r = out[i], g = out[i + 1], b = out[i + 2];
    for (let c = 0; c < 3; c++) out[i + c] = m[c][0] * r + m[c][1] * g + m[c][2] * b;
  }
  return { width: W, height: H, channels: 3, data: out, toWorking: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], curve: null, orientation: src.orientation };
}
function curveAt(t: Float32Array, v: number, c: number): number {
  const x = clamp(v, 0, 1) * 65535, i = Math.min(Math.floor(x), 65534), f = x - i;
  return t[i * 3 + c] * (1 - f) + t[i * 3 + 3 + c] * f;
}
