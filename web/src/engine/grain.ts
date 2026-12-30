/**
 * Dye-cloud granularity calibration (48 µm diffuse RMS) and the per-pixel variance plan.
 * Port of DyeCloudGranularityCalibration; the explicit cloud-placement kernel of the iOS app is not used on the web.
 */
import { type V3, erf, map3, nanExtent } from './math';
import type { Profile } from './data';
import type { Recipe } from './params';

/** [visual RMS ×1000, RGB RMS ×1000, reference is gross density]. Sources are cited in FilmGranularityTable.swift. */
const RMS: Record<string, [number, V3, boolean?]> = {
  fujifilm_c200: [4, [4.69, 5.27, 12.27]], fujifilm_pro_400h: [4, [4.47, 5.26, 13.56]], fujifilm_xtra_400: [4, [4.47, 5.26, 13.56]],
  fujifilm_provia_100f: [8, [14.87, 10.02, 22.57]], fujifilm_velvia_100: [8, [14.87, 10.02, 22.57], true],
  kodak_ektachrome_100: [8, [14.87, 10.02, 22.57], true], kodak_kodachrome_64: [10, [18.59, 12.52, 28.21], true],
  kodak_vision3_50d: [3.46, [4.57, 4.56, 8.33]], kodak_vision3_200t: [4.82, [5.2, 6.37, 15.39]], kodak_vision3_250d: [4.78, [5.39, 6.32, 14.34]],
  kodak_vision3_500t: [5.45, [6.39, 7.12, 19.26]], kodak_verita_200d: [5.21, [7.47, 6.69, 18.36]],
  kodak_ektar_100: [2.4, [2.94, 3.17, 6.58]], kodak_portra_160: [3.1, [3.69, 4.09, 9.18]], kodak_portra_400: [3.9, [4.36, 5.13, 13.22]],
  kodak_gold_200: [4.5, [5.27, 5.93, 13.8]], kodak_ultramax_400: [4.7, [5.25, 6.18, 15.94]], kodak_portra_800: [5, [5.31, 6.55, 18.55]],
  kodak_portra_800_push1: [5.6, [5.95, 7.33, 20.78]], kodak_portra_800_push2: [6.4, [6.8, 8.38, 23.75]],
};

const SIGMA_LNR = 0.2878, S_MIN = 0.5, S_MAX = 1.75, RESIDUAL = 0.245;
export const DIR_GAMMA = 2.11, BINOMIAL_RESIDUAL = RESIDUAL;
const DIR_SIGMA = 5.074, DIR_TAIL_W = 0.06, DIR_TAIL = 50.74, DENSITY_MIN = 0.03, APERTURE_R = 24;
const PARTICLE_SCALE: V3 = [1.6, 1.6, 3.2];
const ECD: V3[] = [[3.9, 2.9, 2.67], [2.5, 1.86, 1.26], [1.24, 1.01, 1.22], [0.8, 0.47, 0.99], [0.43, 0.53, 0.53]];
const FRACTIONS: V3[] = (() => {
  const c = [113, 113, 226, 223, 223], m = [35, 35, 179, 141.5, 141.5], sc = c.reduce((a, b) => a + b), sm = m.reduce((a, b) => a + b);
  return c.map((v, i) => [v / sc, m[i] / sm, 0.5 * (v / sc + m[i] / sm)]);
})();
const AREA_W: V3[] = (() => {
  const s = map3((k) => ECD.reduce((a, e, i) => a + FRACTIONS[i][k] * e[k] * e[k], 0));
  return ECD.map((e) => map3((k) => (e[k] * e[k]) / s[k]));
})();

function i0e(x: number): number {
  if (x < 3.75) { const t = (x / 3.75) ** 2; return (1 + t * (3.5156229 + t * (3.0899424 + t * (1.2067492 + t * (0.2659732 + t * (0.0360768 + t * 0.0045813)))))) * Math.exp(-x); }
  const t = 3.75 / x;
  return (0.39894228 + t * (0.01328592 + t * (0.00225319 + t * (-0.00157565 + t * (0.00916281 + t * (-0.02057706 + t * (0.02635537 + t * (-0.01647633 + t * 0.00392377)))))))) / Math.sqrt(x);
}
function i1e(x: number): number {
  if (x < 3.75) { const t = (x / 3.75) ** 2; return x * (0.5 + t * (0.87890594 + t * (0.51498869 + t * (0.15084934 + t * (0.02658733 + t * (0.00301532 + t * 0.00032411)))))) * Math.exp(-x); }
  const t = 3.75 / x;
  return (0.39894228 + t * (-0.03988024 + t * (-0.00362018 + t * (0.00163801 + t * (-0.01031555 + t * (0.02282967 + t * (-0.02895312 + t * (0.01787654 - t * 0.00420059)))))))) / Math.sqrt(x);
}
const circular = (s: number) => {
  const x = APERTURE_R ** 2 / (2 * s * s);
  return Math.max(0, 1 - (i0e(x) + i1e(x))) / (Math.PI * APERTURE_R ** 2);
};
const square = (s: number, p: number) => {
  const z = p / (2 * s);
  const t = z < 1e-4 ? (1 - (z * z) / 6) / (2 * Math.sqrt(Math.PI) * s) : Math.max(0, erf(z) - (1 - Math.exp(-z * z)) / (Math.sqrt(Math.PI) * z)) / p;
  return t * t;
};

const quad = (() => {
  const out: [number, number][] = [];
  let sum = 0;
  for (let i = 0; i < 64; i++) {
    const z = -5 + ((i + 0.5) * 10) / 64, w = Math.exp(-0.5 * z * z);
    out.push([w, Math.min(Math.max(Math.exp(SIGMA_LNR * z - 0.5 * SIGMA_LNR ** 2), S_MIN), S_MAX)]);
    sum += w;
  }
  return out.map(([w, s]): [number, number] => [(w / sum) * s ** 4, s]);
})();
const overSizes = (f: (s: number) => number) => quad.reduce((a, [w, s]) => a + w * f(s), 0);

function j1(x: number): number {
  if (x < 8) {
    const y = x * x;
    return (x * (72362614232 + y * (-7895059235 + y * (242396853.1 + y * (-2972611.439 + y * (15704.4826 + y * -30.16036606))))))
      / (144725228442 + y * (2300535178 + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y)))));
  }
  const z = 8 / x, y = z * z, q = x - 2.356194491;
  const a = 1 + y * (0.00183105 + y * (-0.00003516396496 + y * (0.000002457520174 + y * -2.40337019e-7)));
  const b = 0.04687499995 + y * (-0.0002002690873 + y * (0.000008449199096 + y * (-8.8228987e-7 + y * 1.05787412e-7)));
  return Math.sqrt(0.636619772 / x) * (Math.cos(q) * a - z * Math.sin(q) * b);
}
/** Spatial DIR transfer through the 48 µm aperture. */
function circularDir(s: number): [number, number] {
  let den = 0, n1 = 0, n2 = 0;
  const nK = 512, dk = (2.5 - 1e-5) / (nK - 1);
  for (let i = 0; i < nK; i++) {
    const k = 1e-5 + i * dk, r = k * APERTURE_R, j = r > 1e-8 ? (2 * j1(r)) / r : 1, k2 = k * k;
    const w = (i === 0 || i === nK - 1 ? 0.5 : 1) * k * j * j * Math.exp(-k2 * s * s), g = (1 - DIR_TAIL_W) * Math.exp(-0.5 * k2 * DIR_SIGMA ** 2);
    let a = 0, b = 0;
    for (let t = 0; t < 16; t++) {
      const th = ((t + 0.5) * Math.PI) / 32, x = (k * Math.cos(th) * DIR_TAIL) ** 2, y = (k * Math.sin(th) * DIR_TAIL) ** 2;
      const h = g + DIR_TAIL_W / ((1 + x) * (1 + y));
      a += h; b += h * h;
    }
    den += w; n1 += (w * a) / 16; n2 += (w * b) / 16;
  }
  return [n1 / den, n2 / den];
}
/** Spatial DIR transfer through a square pixel. */
function squareDir(s: number, p: number): [number, number] {
  const nK = 192, kMax = Math.min(Math.max(8 / p, 6 / Math.max(s, 0.25)), 10), dk = (kMax - 1e-5) / (nK - 1);
  let W = 0, G = 0, E = 0, GG = 0, EE = 0, GE = 0;
  for (let i = 0; i < nK; i++) {
    const k = 1e-5 + i * dk, u = (k * p) / 2, sinc = u > 1e-8 ? Math.sin(u) / u : 1, k2 = k * k;
    const w = (i === 0 || i === nK - 1 ? 0.5 : 1) * sinc * sinc * Math.exp(-k2 * s * s), g = Math.exp(-0.5 * k2 * DIR_SIGMA ** 2), e = 1 / (1 + k2 * DIR_TAIL ** 2);
    W += w; G += w * g; E += w * e; GG += w * g * g; EE += w * e * e; GE += w * g * e;
  }
  const a = 1 - DIR_TAIL_W, b = DIR_TAIL_W, d = W * W;
  return [(a * G * G + b * E * E) / d, (a * a * GG * GG + 2 * a * b * GE * GE + b * b * EE * EE) / d];
}

const prob = (d: number, lo: number, w: number) => (w > 1e-9 ? Math.min(Math.max((d - lo) / w, 0), 1) : 0);
const binom = (p: number) => p * (1 - p) + RESIDUAL * p * p;

export interface GrainLayer { capLo: V3; capWidth: V3; variance: V3; c1: V3; c2: V3 }
export interface GrainPlan { layers: GrainLayer[]; /** variance-weighted cloud σ in µm per channel */ cloudUM: V3 }

export function grainPlan(film: Profile, curves: number[][], r: Recipe, pixelUM: number): GrainPlan | null {
  const g = r.grain;
  if (!g.active || !(g.particleArea > 0) || !(pixelUM > 0)) return null;
  const [, rgb, gross] = RMS[film.info.stock] ?? [4, [4.69, 5.27, 12.27] as V3], n = g.sublayers ? 5 : 1;
  const { max } = nanExtent(curves), areaScale = Math.sqrt(g.particleArea / 0.2), c = r.couplers;
  const eff = c.active ? Math.max(c.amount, 0) * Math.max(c.same, 0) : 0;
  const dir = map3((k) => (1 + Math.max(c.gammaSame[k], 0)) / (1 + Math.max(c.gammaSame[k], 0) * eff));
  const layers: GrainLayer[] = Array.from({ length: n }, () => ({ capLo: [0, 0, 0], capWidth: [0, 0, 0], variance: [0, 0, 0], c1: [0, 0, 0], c2: [0, 0, 0] }));
  const cloudUM: V3 = [0, 0, 0], f2s = 1 / Math.sqrt(8 * Math.LN2);
  for (let k = 0; k < 3; k++) {
    const D = max[k] > 1e-6 ? max[k] : 1, dRef = gross ? Math.max(1 - DENSITY_MIN, 0) : 1, alpha = (DIR_GAMMA * dRef) / (1 + DIR_GAMMA * dRef);
    let cum = 0, v48 = 0;
    const info = layers.map((L, i) => {
      const f = n === 1 ? 1 : FRACTIONS[i][k], a = n === 1 ? 1 : AREA_W[i][k];
      const s = (n === 1 ? 2 : Math.hypot(ECD[i][k], 1.4)) * f2s * Math.sqrt(dir[k]);
      const w = f * D, rel = w * D * Math.max(PARTICLE_SCALE[k] * a, 1e-6), [c1, c2] = circularDir(s);
      L.capLo[k] = cum; L.capWidth[k] = w;
      v48 += rel * binom(prob(dRef, cum, w)) * overSizes((m) => circular(m * s)) * Math.max(0, 1 - 2 * c1 * alpha + c2 * alpha * alpha);
      cum += w;
      return { s, rel };
    });
    const target = (rgb[k] * 0.001 * areaScale * dir[k]) ** 2;
    let scale = v48 > 1e-24 ? target / v48 : 0;
    scale *= apertureScale(info.map((x) => x.rel * scale), layers.map((L) => L.capLo[k]), layers.map((L) => L.capWidth[k]), info.map((x) => x.s), dRef, pixelUM, target);
    let vs = 0, v = 0;
    layers.forEach((L, i) => {
      const { s, rel } = info[i];
      L.variance[k] = Math.max(scale * rel * overSizes((m) => square(m * s, pixelUM)), 0);
      [L.c1[k], L.c2[k]] = squareDir(s, pixelUM);
      vs += L.variance[k] * s; v += L.variance[k];
    });
    cloudUM[k] = v > 0 ? vs / v : 0;
  }
  return { layers, cloudUM };
}

const anti = (x: number, s: number) => 0.5 * x * erf((0.5 * x) / s) + (s / Math.sqrt(Math.PI)) * Math.exp(-(((0.5 * x) / s) ** 2));
/** Corrects for the difference between density-averaged and transmittance-averaged 48 µm readings. */
function apertureScale(v: number[], lo: number[], w: number[], sigma: number[], dRef: number, p: number, target: number): number {
  if (!(target > 1e-24)) return 1;
  const b2 = Math.LN10 ** 2, a = (1 - DIR_TAIL_W) * ((DIR_GAMMA * dRef) / (1 + DIR_GAMMA * dRef));
  const L = Math.min(Math.ceil(16 / p) + 1, 10), side = 2 * L + 1, C = new Float64Array(side * side);
  const z = [-2.8569700138728056, -1.3556261799742659, 0, 1.3556261799742659, 2.8569700138728056], zw = [0.011257411327720689, 0.22207592200561264, 8 / 15, 0.22207592200561264, 0.011257411327720689];
  const corr = (s: number) => Array.from({ length: side }, (_, i) => { const k = (i - L) * p; return (anti(k + p, s) - 2 * anti(k, s) + anti(k - p, s)) / (p * p); });
  v.forEach((vc, i) => {
    const wl = vc * binom(prob(dRef, lo[i], w[i]));
    if (!(wl > 1e-24)) return;
    z.forEach((zz, q) => {
      const m = Math.min(Math.max(Math.exp(SIGMA_LNR * zz - 0.5 * SIGMA_LNR ** 2), S_MIN), S_MAX), s = sigma[i] * m;
      const p0 = corr(s), p1 = corr(Math.sqrt(s * s + 0.5 * DIR_SIGMA ** 2)), p2 = corr(Math.hypot(s, DIR_SIGMA)), wt = wl * zw[q] * m ** 4;
      for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) C[y * side + x] += wt * (p0[y] * p0[x] - 2 * a * p1[y] * p1[x] + a * a * p2[y] * p2[x]);
    });
  });
  const R = APERTURE_R, area = Math.PI * R * R, W = Array.from(C, (_, i) => {
    const d = p * Math.hypot((i % side) - L, Math.floor(i / side) - L);
    return d < 2 * R ? ((2 * R * R * Math.acos(d / (2 * R)) - 0.5 * d * Math.sqrt(4 * R * R - d * d)) / area ** 2) * p * p : 0;
  });
  let a0 = 0, a1 = 1;
  for (let k = 0; k < 32; k++) {
    const m = (a0 + a1) / 2;
    let e = 0;
    W.forEach((ww, i) => { if (ww > 0) { const x = Math.min(Math.max(b2 * m * C[i], -20), 20); e += ww * (Math.exp(x) - 1 - x); } });
    if (m * target + e / b2 > target) a1 = m; else a0 = m;
  }
  return (a0 + a1) / 2;
}
