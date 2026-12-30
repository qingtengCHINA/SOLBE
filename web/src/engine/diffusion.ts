/** Resolves diffusion-filter settings into a sum of exponential halos. */
import { type V3, clamp, interp, map3 } from './math';
import type { DiffusionFamily, DiffusionFilter } from './params';

interface Group { lambda: number; spread: number; n: number; alpha: number }
const SHAPES: Record<DiffusionFamily, { core: Group; halo: Group; bloom: Group; w: V3; warmth: number; gain: number }> = {
  glimmerglass: { core: { lambda: 10, spread: 1.5, n: 2, alpha: 3 }, halo: { lambda: 50, spread: 2, n: 3, alpha: 3 }, bloom: { lambda: 260, spread: 2.5, n: 4, alpha: 3.2 }, w: [0.6, 0.3, 0.1], warmth: 0, gain: 0.65 },
  black_pro_mist: { core: { lambda: 16, spread: 1.5, n: 2, alpha: 3 }, halo: { lambda: 95, spread: 2, n: 3, alpha: 3 }, bloom: { lambda: 380, spread: 2.5, n: 4, alpha: 3.5 }, w: [0.4, 0.47, 0.13], warmth: 0.65, gain: 0.75 },
  pro_mist: { core: { lambda: 14, spread: 1.5, n: 2, alpha: 3 }, halo: { lambda: 150, spread: 2, n: 3, alpha: 3 }, bloom: { lambda: 650, spread: 2.5, n: 4, alpha: 2.9 }, w: [0.28, 0.42, 0.3], warmth: 0.4, gain: 1.05 },
  cinebloom: { core: { lambda: 20, spread: 1.5, n: 2, alpha: 3 }, halo: { lambda: 200, spread: 2, n: 3, alpha: 3 }, bloom: { lambda: 1000, spread: 2.5, n: 4, alpha: 2.5 }, w: [0.22, 0.3, 0.48], warmth: 0.85, gain: 1 },
};
const WARM_AXIS: V3 = [1.3, 0.15, -1.45];
/** exp(-r/λ) as three Gaussians: [amplitude, σ/λ]. */
export const EXP_FIT: [number, number][] = [[0.1633, 0.536], [0.6496, 1.5236], [0.187, 2.7684]];

const expand = (g: Group, size: number, bloom: boolean): { l: number[]; w: number[] } => {
  const c = g.lambda * Math.max(size, 1e-6), a = Math.log(c / g.spread), b = Math.log(c * g.spread);
  const l = Array.from({ length: g.n }, (_, i) => Math.exp(a + (i * (b - a)) / (g.n - 1)));
  const w = l.map((v) => (bloom ? Math.pow(v, 2 - g.alpha) : 1)), s = w.reduce((x, y) => x + y);
  return { l, w: w.map((v) => v / s) };
};

export function resolveDiffusion(f: DiffusionFilter): { scatter: number; items: { lambdaUM: number; weight: V3 }[] } | null {
  if (!f.active || !(f.strength > 0) || !(f.scale > 0)) return null;
  const S = SHAPES[f.family];
  const scatter = clamp(interp(Math.log2(Math.max(f.strength, 1e-6)), [-3, -2, -1, 0, 1], [0.1, 0.2, 0.35, 0.55, 0.75]) * S.gain, 0, 0.99);
  let [wc, wh, wb] = [S.w[0] * Math.max(f.coreIntensity, 0), S.w[1] * Math.max(f.haloIntensity, 0), S.w[2] * Math.max(f.bloomIntensity, 0)];
  const t = wc + wh + wb;
  if (t > 0) { wc /= t; wh /= t; wb /= t; } else [wc, wh, wb] = S.w;
  const core = expand(S.core, f.coreSize, false), halo = expand(S.halo, f.haloSize, false), bloom = expand(S.bloom, f.bloomSize, true);
  const warm = clamp(S.warmth + f.warmth, -1.5, 1.5), n = halo.w.length;
  const g = halo.w.map((_, i) => -1 + (2 * i) / (n - 1)), mean = g.reduce((a, v, i) => a + v * halo.w[i], 0);
  const perChannel = map3((c) => c).map((c) => {
    const raw = halo.w.map((w, i) => Math.max(w * (1 + warm * WARM_AXIS[c] * (g[i] - mean)), 0)), s = raw.reduce((a, b) => a + b);
    return s > 0 ? raw.map((v) => v / s) : halo.w;
  });
  const items = [
    ...core.l.map((l, i) => ({ lambdaUM: l * f.scale, weight: map3(() => wc * core.w[i]) })),
    ...halo.l.map((l, i) => ({ lambdaUM: l * f.scale, weight: map3((c) => wh * perChannel[c][i]) })),
    ...bloom.l.map((l, i) => ({ lambdaUM: l * f.scale, weight: map3(() => wb * bloom.w[i]) })),
  ].filter((i) => Math.max(...i.weight) > 0);
  return { scatter, items };
}
