/** Characteristic curves: DIR couplers and print-paper morphing. */
import { type M3, type V3, erf, interp, mulV, nanExtent, transpose } from './math';
import type { Profile } from './data';
import type { Recipe } from './params';

export const normalizedCurves = (p: Profile): number[][] => {
  const { min } = nanExtent(p.data.densityCurves);
  return p.data.densityCurves.map((r) => r.map((v, c) => v - min[c]));
};

export function couplerMatrix(r: Recipe['couplers']): M3 {
  const s = r.gammaSame.map((g) => g * r.same * r.amount), k = r.inter * r.amount;
  return [
    [s[0], r.gammaR[0] * k, r.gammaR[1] * k],
    [r.gammaG[0] * k, s[1], r.gammaG[1] * k],
    [r.gammaB[0] * k, r.gammaB[1] * k, s[2]],
  ];
}

/** Curves the film would have had without inhibitors, so that correction restores the published ones for neutrals. */
export function curvesBeforeCouplers(curves: number[][], logE: number[], m: M3, positive: boolean): number[][] {
  const { max } = nanExtent(curves), mt = transpose(m);
  const x: number[][] = [[], [], []];
  curves.forEach((d, j) => {
    const corr = mulV(mt, positive ? (d.map((v, c) => max[c] - v) as V3) : d);
    for (let c = 0; c < 3; c++) x[c].push(logE[j] - corr[c]);
  });
  const cols = [0, 1, 2].map((c) => {
    const fp = curves.map((d) => (positive ? -d[c] : d[c]));
    return logE.map((e) => (positive ? -interp(e, x[c], fp) : interp(e, x[c], fp)));
  });
  return logE.map((_, j) => [cols[0][j], cols[1][j], cols[2][j]]);
}

const SIGMA_FLOOR = 0.05;
const GUMBEL_LOC = -Math.log(Math.log(2)), GUMBEL_W = 0.5 * Math.log(2) * Math.sqrt(2 * Math.PI);
function layerCDF(z: number, positive: boolean, mix: number): number {
  const s = positive ? -z : z, n = 0.5 * (1 + erf(s / Math.SQRT2));
  return mix > 0 ? (1 - mix) * n + mix * Math.exp(-Math.exp(-(s / GUMBEL_W + GUMBEL_LOC))) : n;
}
const channelDensity = (e: number, c: number[], a: number[], s: number[], pos: boolean, mix: number) => {
  let t = 0;
  for (let i = 0; i < c.length; i++) t += a[i] * layerCDF((e - c[i]) / s[i], pos, mix);
  return t;
};

/** Print density curves after contrast, layer gamma and developer-exhaustion edits. */
export function morphedPrintCurves(p: Profile, m: Recipe['paper']): number[][] {
  const { centers, amplitudes, sigmas } = p.data.raw.model as Record<string, number[][]>;
  const E = p.data.logExposure, pos = p.info.type === 'positive';
  if (!m.morph && m.fast === 1 && m.slow === 1) {
    return E.map((e) => centers.map((c, ch) => channelDensity(e * m.gamma, c, amplitudes[ch], sigmas[ch], pos, 0)));
  }
  // Fast/slow gammas apply without the full morph; colour gammas and exhaustion are neutral by default.
  const gammas = [m.red, m.green, m.blue], mix = m.exhaustion;
  const cols = centers.map((c0, ch) => {
    const order = c0.map((_, i) => i).sort((a, b) => c0[a] - c0[b]), fast = order[0];
    const base = m.gamma * gammas[ch];
    const g = c0.map((_, i) => base * (i === fast ? m.fast : m.slow));
    let c = c0.map((v, i) => v / g[i]);
    const s = sigmas[ch].map((v, i) => Math.max(v / g[i], SIGMA_FLOOR)), a = amplitudes[ch];
    if (Math.abs(mix) > 1e-8) {
      const target = channelDensity(0, c, a, s, pos, 0);
      const f = (o: number) => channelDensity(0, c.map((v) => v + o), a, s, pos, mix) - target;
      const o = bracketedRoot(f);
      c = c.map((v) => v + o);
    }
    return E.map((e) => channelDensity(e, c, a, s, pos, mix));
  });
  return E.map((_, j) => cols.map((c) => c[j]));
}

function bracketedRoot(f: (x: number) => number): number {
  if (Math.abs(f(0)) <= 1e-12) return 0;
  let lo = -0.25, hi = 0.25;
  for (let i = 0; i < 12; i++, lo *= 2, hi *= 2) {
    let a = f(lo);
    const b = f(hi);
    if (a === 0) return lo;
    if (b === 0) return hi;
    if (a * b > 0) continue;
    for (let k = 0; k < 60; k++) {
      const m = (lo + hi) / 2, v = f(m);
      if (v === 0) return m;
      if (a * v < 0) hi = m; else { lo = m; a = v; }
    }
    return (lo + hi) / 2;
  }
  return 0;
}
