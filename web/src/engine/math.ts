/** Small double-precision helpers shared by the CPU side of the engine. */
export type V3 = [number, number, number];
/** Row-major 3x3 matrix. */
export type M3 = [V3, V3, V3];

export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
export const v3 = (v: number): V3 => [v, v, v];
export const map3 = (f: (c: 0 | 1 | 2) => number): V3 => [f(0), f(1), f(2)];
export const dot3 = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const mulV = (m: M3, v: ArrayLike<number>): V3 => [dot3(m[0], v), dot3(m[1], v), dot3(m[2], v)];
export const IDENTITY: M3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export function mulM(a: M3, b: M3): M3 {
  const col = (j: number): V3 => [b[0][j], b[1][j], b[2][j]];
  const c = [col(0), col(1), col(2)];
  return a.map((r) => c.map((k) => dot3(r, k))) as M3;
}

export function transpose(m: M3): M3 {
  return [0, 1, 2].map((i) => [m[0][i], m[1][i], m[2][i]]) as M3;
}

export function invert(m: M3): M3 {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e;
  const det = a * A + d * B + g * C;
  const s = 1 / det;
  return [
    [A * s, B * s, C * s],
    [(f * g - d * i) * s, (a * i - c * g) * s, (c * d - a * f) * s],
    [(d * h - e * g) * s, (b * g - a * h) * s, (a * e - b * d) * s],
  ];
}

/** Signed power: sign(a)·|a|^p. */
export const spow = (a: number, p: number) => (a === 0 ? 0 : a > 0 ? Math.pow(a, p) : -Math.pow(-a, p));

/** Error function: Maclaurin series near zero, continued fraction in the tails (~1e-15). */
export function erf(x: number): number {
  const a = Math.abs(x);
  if (a > 6) return Math.sign(x);
  if (a < 2.5) {
    let term = a, sum = a;
    for (let n = 1; n < 80; n++) {
      term *= (-a * a) / n;
      const add = term / (2 * n + 1);
      sum += add;
      if (Math.abs(add) < 1e-17 * Math.abs(sum)) break;
    }
    return Math.sign(x) * (2 / Math.sqrt(Math.PI)) * sum;
  }
  let f = 0;
  for (let n = 60; n >= 1; n--) f = n / 2 / (a + f);
  return Math.sign(x) * (1 - Math.exp(-a * a) / (Math.sqrt(Math.PI) * (a + f)));
}

export function nanMean(values: ArrayLike<number>): number {
  let s = 0, n = 0;
  for (let i = 0; i < values.length; i++) if (!Number.isNaN(values[i])) { s += values[i]; n++; }
  return n ? s / n : NaN;
}

export function nanExtent(rows: number[][]): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const r of rows) for (let c = 0; c < 3; c++) {
    const v = r[c];
    if (Number.isNaN(v)) continue;
    if (v < min[c]) min[c] = v;
    if (v > max[c]) max[c] = v;
  }
  for (let c = 0; c < 3; c++) if (min[c] === Infinity) { min[c] = NaN; max[c] = NaN; }
  return { min, max };
}

/** np.interp with a right-biased search and clamped ends. */
export function interp(x: number, xp: ArrayLike<number>, fp: ArrayLike<number>): number {
  const k = xp.length;
  if (!k) return NaN;
  if (k === 1 || x <= xp[0]) return fp[0];
  if (x >= xp[k - 1]) return fp[k - 1];
  let lo = 0, hi = k;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xp[mid] <= x) lo = mid + 1; else hi = mid;
  }
  const i = lo - 1;
  const dx = xp[i + 1] - xp[i];
  return dx === 0 ? fp[i] : fp[i] + ((x - xp[i]) / dx) * (fp[i + 1] - fp[i]);
}

const mitchell = (t: number) => {
  const x = Math.abs(t), b = 1 / 3, c = 1 / 3;
  if (x < 1) return ((12 - 9 * b - 6 * c) * x * x * x + (-18 + 12 * b + 6 * c) * x * x + (6 - 2 * b)) / 6;
  if (x < 2) return ((-b - 6 * c) * x * x * x + (6 * b + 30 * c) * x * x + (-12 * b - 48 * c) * x + (8 * b + 24 * c)) / 6;
  return 0;
};

/** Mitchell–Netravali sampling of an [L][L][3] table with reflected borders. */
export function sampleCubic2D(lut: ArrayLike<number>, L: number, u: number, v: number): V3 {
  const place = (t: number): [number, number] => {
    const c = clamp(t * (L - 1), 0, L - 1);
    if (c >= L - 1) return [L - 2, 1];
    const b = Math.floor(c);
    return [b, c - b];
  };
  const safe = (i: number) => (i < 0 ? -i : i >= L ? 2 * (L - 1) - i : i);
  const [xb, xf] = place(u), [yb, yf] = place(v);
  const out: V3 = [0, 0, 0];
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const wx = mitchell(xf + 1 - i), xi = safe(xb - 1 + i);
    for (let j = 0; j < 4; j++) {
      const w = wx * mitchell(yf + 1 - j), o = (xi * L + safe(yb - 1 + j)) * 3;
      sum += w;
      out[0] += w * lut[o]; out[1] += w * lut[o + 1]; out[2] += w * lut[o + 2];
    }
  }
  return [out[0] / sum, out[1] / sum, out[2] / sum];
}
