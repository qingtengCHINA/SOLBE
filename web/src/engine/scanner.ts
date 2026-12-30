/** Film scanner models, density inversion and frame balance. */
import { type M3, type V3, clamp, dot3, map3, mulV, nanExtent } from './math';
import { type Profile, spectral } from './data';
import { decodeCCTF } from './color';
import type { Recipe, ScannerModel } from './params';

export interface ScannerSpec {
  label: string; pitchUM: number; circular: boolean; lensBlurUM: number; bands: [number, number][]; unmix: M3;
  negativeGamma: number; toneGamma: number; toneDMax: number; balance: number;
  nr: { on: boolean; amount: number; sigma: number }; usm: { on: boolean; amount: number; sigma: number };
}
const LAB: M3 = [[1.028, -0.028, 0], [-0.022, 1.05, -0.028], [0, -0.032, 1.032]];
const LED: [number, number][] = [[645, 20], [540, 20], [450, 20]];
export const SCANNERS: Record<ScannerModel, ScannerSpec> = {
  hs1800: { label: 'Noritsu HS-1800', pitchUM: 5.32, circular: false, lensBlurUM: 2.86, bands: LED, unmix: LAB, negativeGamma: 0.62, toneGamma: 1.4, toneDMax: 2.2, balance: 0.65, nr: { on: false, amount: 0, sigma: 12 }, usm: { on: false, amount: 0, sigma: 4 } },
  sp3000: { label: 'Fujifilm SP-3000', pitchUM: 6.84, circular: false, lensBlurUM: 4.36, bands: LED, unmix: LAB, negativeGamma: 0.62, toneGamma: 1.55, toneDMax: 2.25, balance: 0.85, nr: { on: true, amount: 0.85, sigma: 17 }, usm: { on: true, amount: 0.45, sigma: 6 } },
  flextight_x5: { label: 'Hasselblad Flextight X5', pitchUM: 4.375, circular: false, lensBlurUM: 1.9, bands: [[615, 70], [535, 65], [455, 60]], unmix: [[1.075, -0.075, 0], [-0.06, 1.15, -0.09], [0, -0.11, 1.11]], negativeGamma: 0.62, toneGamma: 1.25, toneDMax: 2.35, balance: 0.35, nr: { on: false, amount: 0, sigma: 8 }, usm: { on: false, amount: 0, sigma: 3 } },
  drum: { label: 'Drum Scanner', pitchUM: 10, circular: true, lensBlurUM: 1.07, bands: [[625, 60], [535, 55], [455, 50]], unmix: [[1.062, -0.062, 0], [-0.05, 1.125, -0.075], [0, -0.09, 1.09]], negativeGamma: 0.62, toneGamma: 1.2, toneDMax: 2.45, balance: 0, nr: { on: false, amount: 0, sigma: 6 }, usm: { on: false, amount: 0, sigma: 2.5 } },
};

export function applyScannerDefaults(r: Recipe, model: ScannerModel): Recipe {
  const s = SCANNERS[model], o = r.scanner;
  Object.assign(o, {
    model, lensBlurUM: s.lensBlurUM, nrOn: s.nr.on, nrAmount: s.nr.amount, nrSigmaUM: s.nr.sigma,
    usmOn: s.usm.on, usmAmount: s.usm.amount, usmSigmaUM: s.usm.sigma, whiteOn: true, blackOn: true,
  });
  return r;
}
/** The print path has no scanner by default. */
export function bypassScanner(r: Recipe): Recipe {
  Object.assign(r.scanner, { lensBlurUM: 0, nrOn: false, nrAmount: 0, nrSigmaUM: 12, usmOn: false, usmAmount: 0, usmSigmaUM: 4, whiteOn: false, blackOn: false });
  return r;
}

export function nativePitchUM(model: ScannerModel, formatMM: number): number {
  const p = SCANNERS[model].pitchUM;
  if (formatMM <= 35 || model === 'drum') return p;
  if (model === 'hs1800') return 56000 / 4824;
  if (model === 'sp3000') return 56000 / 3637;
  return 25400 / (formatMM >= 120 ? 2040 : 3200);
}
export function opticalBlurUM(r: Recipe): number {
  const s = SCANNERS[r.scanner.model];
  return Math.hypot(Math.max(r.scanner.lensBlurUM, 0), s.circular ? nativePitchUM(r.scanner.model, r.camera.formatMM) / 4 : 0);
}

export function bandWeights(s: ScannerSpec): { weights: number[][]; inv: V3 } {
  const weights = spectral().wavelengths.map((w) => s.bands.map(([c, f]) => Math.exp(-0.5 * ((w - c) / Math.max(f / 2.354820045, 1)) ** 2)));
  return { weights, inv: map3((c) => 1 / weights.reduce((a, w) => a + w[c], 0)) };
}
function bandDensity(density: number[], s: ScannerSpec): V3 {
  const { weights, inv } = bandWeights(s), a = [0, 0, 0];
  density.forEach((d, w) => { const t = Math.pow(10, -d); if (Number.isFinite(t)) for (let c = 0; c < 3; c++) a[c] += t * weights[w][c]; });
  return map3((c) => -Math.log10(Math.max(a[c] * inv[c], 1e-6)));
}

export interface Tone { gamma: number; dMax: number; strength: number }
const D_MID = -Math.log10(0.184);
export function toneCurve(rgb: V3, t: Tone): V3 {
  if (!(t.gamma > 0 && t.strength > 0)) return rgb;
  const dm = Math.max(t.dMax, D_MID + 0.25), k = t.gamma / (D_MID * (1 - D_MID / dm)), s = clamp(t.strength, 0, 1);
  return rgb.map((x) => {
    const v = Math.max(x, 0), u = Math.log10(Math.max(v, 1e-6) / 0.184);
    const c = Math.pow(10, -dm / (1 + (dm / D_MID - 1) * Math.exp(clamp(k * u, -30, 30))));
    return v + (c - v) * s;
  }) as V3;
}

export interface ScanSetup { spec: ScannerSpec; positive: boolean; base: V3; endBase: V3; endMax: V3; tone: Tone; colorGain: V3; invGamma: number }

export function scanSetup(film: Profile, r: Recipe, midgray: number[]): ScanSetup {
  const spec = SCANNERS[r.scanner.model], positive = film.info.type === 'positive', { max } = nanExtent(film.data.densityCurves);
  const bd = film.data.baseDensity, dense = bd.map((d, w) => d + dot3(max, film.data.channelDensity[w]));
  const c = clamp(r.scanner.contrast, 0, 3), invGamma = 1 / Math.max(spec.negativeGamma, 0.1);
  const tone: Tone = positive || c <= 1e-4 ? { gamma: 0, dMax: spec.toneDMax, strength: 0 }
    : c <= 1 ? { gamma: spec.toneGamma, dMax: spec.toneDMax, strength: c } : { gamma: 1 + (spec.toneGamma - 1) * c, dMax: spec.toneDMax, strength: 1 };
  let colorGain: V3 = [1, 1, 1];
  if (r.enlarger.shiftM !== 0 || r.enlarger.shiftY !== 0) {
    const s: V3 = [0, r.enlarger.shiftM / 100, r.enlarger.shiftY / 100], u = mulV(spec.unmix, s);
    colorGain = map3((k) => Math.pow(10, positive ? s[k] : u[k] * invGamma));
  }
  return { spec, positive, base: bandDensity(midgray, spec), endBase: bandDensity(bd, spec), endMax: bandDensity(dense, spec), tone, colorGain, invGamma };
}

/** Transmittance → linear positive anchored at 18.4 % grey, before balancing. */
export function invertT(T: V3, s: ScanSetup): V3 {
  const t = T.map((v) => Math.max(v, 1e-5));
  if (s.positive) return map3((c) => clamp((t[c] * 0.184) / Math.max(Math.pow(10, -s.base[c]), 1e-5), 0, 16));
  const u = mulV(s.spec.unmix, map3((c) => -Math.log10(t[c]) - s.base[c]));
  return map3((c) => 0.184 * Math.pow(10, clamp(u[c] * s.invGamma, -6, 6)));
}

/** Trimmed log-mean frame balance over a small transmittance proxy (RGB or RGBA). */
export function balanceGain(proxy: ArrayLike<number>, stride: number, s: ScanSetup): V3 {
  const k = clamp(s.spec.balance, 0, 1), n = Math.floor(proxy.length / stride);
  if (!(k > 0) || !n) return [1, 1, 1];
  const v: number[][] = [[], [], []];
  for (let i = 0; i < n; i++) {
    const u = invertT([proxy[i * stride], proxy[i * stride + 1], proxy[i * stride + 2]], s);
    for (let c = 0; c < 3; c++) if (Number.isFinite(u[c]) && u[c] > 1e-6) v[c].push(u[c]);
  }
  if (v.some((x) => !x.length)) return [1, 1, 1];
  const mean = v.map((x) => {
    x.sort((a, b) => a - b);
    let lo = Math.floor(x.length * 0.1), hi = Math.ceil(x.length * 0.9), sum = 0;
    if (hi <= lo) { lo = 0; hi = x.length; }
    for (let i = lo; i < hi; i++) sum += Math.log(x[i]);
    return Math.exp(sum / (hi - lo));
  });
  const y = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2];
  if (!(y > 1e-6)) return [1, 1, 1];
  const e = Math.pow(clamp(0.184 / y, 0.5, 2), 0.4 * k);
  return map3((c) => e * Math.pow(clamp(y / Math.max(mean[c], 1e-6), 0.65, 1.54), 0.6 * k));
}

export function scanLevels(r: Recipe, s: ScanSetup, gain: V3): { m: number; q: number } {
  const o = r.scanner;
  if (!o.blackOn && !o.whiteOn) return { m: 1, q: 0 };
  const luma = (d: V3) => {
    const u = invertT(map3((c) => Math.pow(10, -d[c])), s);
    return dot3(toneCurve(map3((c) => Math.max(u[c] * gain[c], 0)), s.tone), [0.2126, 0.7152, 0.0722]);
  };
  const yB = clamp(luma(s.positive ? s.endMax : s.endBase), 0, 0.15);
  const yW = s.positive ? clamp(luma(s.endBase), 0.5, 2) : Math.max(Math.min(luma(s.endMax), 1), yB + 0.1);
  const w = o.whiteOn ? decodeCCTF(o.white, 'sRGB') : yW, b = o.blackOn ? decodeCCTF(o.black, 'sRGB') : yB;
  const m = (w - b) / (yW - yB + 1e-10);
  return { m, q: b - m * yB };
}

/** Sparse per-axis filter combining sensor aperture integration and reconstruction. */
export function samplingAxis(length: number, pitchPx: number, circular: boolean): { offsets: Int32Array; taps: Float32Array } | null {
  if (!(length > 1 && pitchPx > 0)) return null;
  const count = Math.max(1, Math.round(length / pitchPx));
  if (count === length) return null;
  const step = length / count, offsets = new Int32Array(length + 1), taps: number[] = [];
  for (let x = 0; x < length; x++) {
    const w = new Map<number, number>();
    const add = (i: number, v: number) => { const k = clamp(i, 0, length - 1); w.set(k, (w.get(k) ?? 0) + v); };
    const sample = (cell: number, v: number) => {
      const left = clamp(cell, 0, count - 1) * step;
      if (circular) {
        if (step < 1) return add(Math.floor(left + step / 2), v);
        const c = left + (step - 1) / 2, i = Math.floor(c), f = c - i;
        add(i, v * (1 - f)); add(i + 1, v * f);
        return;
      }
      const right = left + step;
      for (let i = Math.floor(left); i < Math.ceil(right); i++) add(i, (v * (Math.min(right, i + 1) - Math.max(left, i))) / step);
    };
    if (step > 1) {
      const u = (x + 0.5) / step - 0.5, i = Math.floor(u), f = u - i;
      sample(i, 1 - f); sample(i + 1, f);
    } else {
      for (let i = Math.floor(x / step); i < Math.ceil((x + 1) / step); i++) {
        const o = Math.min(x + 1, (i + 1) * step) - Math.max(x, i * step);
        if (o > 0) sample(i, o);
      }
    }
    for (const k of [...w.keys()].sort((a, b) => a - b)) taps.push(k, w.get(k)!);
    offsets[x + 1] = taps.length / 2;
  }
  return { offsets, taps: Float32Array.from(taps) };
}
