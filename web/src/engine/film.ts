/** Spectral exposure and printing maths shared by the reference path and the GPU tables. */
import { type M3, type V3, erf, interp, map3, mulM, mulV, nanExtent, nanMean, sampleCubic2D } from './math';
import { type Profile, spectral } from './data';
import { type XY, compressXY, decodeCCTF, illuminant, illuminantXY, quad2tri, rgbToRGB, rgbToXYZ, tri2quad, xyzToXY } from './color';
import type { Recipe } from './params';

const pow10 = (x: number) => Math.pow(10, x);
const sensitivityOf = (p: Profile): number[][] => p.data.logSensitivity.map((r) => r.map((v) => (Number.isNaN(v) ? 0 : pow10(v))));

/* ---------- film exposure ---------- */
function weightedNormalize(sens: number[][], illu: number[], weight: number[][]): number[][] {
  const num = [0, 0, 0], den = [0, 0, 0];
  sens.forEach((s, w) => s.forEach((v, c) => { num[c] += v * illu[w] * weight[w][c]; den[c] += v * illu[w]; }));
  const norm = num.map((n, c) => (den[c] !== 0 ? n / den[c] : 1));
  return sens.map((s, w) => s.map((v, c) => (v * weight[w][c]) / norm[c]));
}

function filmSensitivity(film: Profile, r: Recipe): number[][] {
  const s = sensitivityOf(film), { uv, ir } = r.camera;
  if (!(uv[0] > 0 || ir[0] > 0)) return s;
  const a = Math.min(Math.max(uv[0], 0), 1), b = Math.min(Math.max(ir[0], 0), 1);
  const bp = spectral().wavelengths.map((w) => {
    const v = (1 - a + a * (0.5 * erf((w - uv[1]) / uv[2]) + 0.5)) * (1 - b + b * (0.5 * erf((w - ir[1]) / -ir[2]) + 0.5));
    return [v, v, v];
  });
  return weightedNormalize(s, illuminant(film.info.referenceIlluminant), bp);
}

function lockedLogistic(x: number, mu: number, sigma: number, nu: number): number {
  const n = Math.max(nu, 1e-5), s = 1 / (sigma * Math.sqrt(2 * Math.PI));
  const k = (2 * n * s) / (1 - Math.pow(2, -n));
  const e = Math.min(Math.max(-k * (x - mu), -500), 500), nl = n * Math.LN2;
  const b = (nl > 50 ? nl + Math.log1p(-Math.exp(-nl)) : Math.log(Math.expm1(nl))) + e;
  const m = Math.max(0, b);
  return Math.exp(-(m + Math.log(Math.exp(-m) + Math.exp(b - m))) / n);
}
function bandpassWindow(p: number[]): number[][] {
  const wl = spectral().wavelengths;
  if (p.length >= 8) {
    const uv = [p[0], p[0], p[4]], ir = [p[5], p[2], p[2]];
    return wl.map((w) => map3((c) => lockedLogistic(w, uv[c], p[1], p[6]) * (1 - lockedLogistic(w, ir[c], p[3], p[7]))));
  }
  return wl.map((w) => {
    const v = 0.5 * (1 + erf((w - p[0]) / (p[1] * Math.SQRT2))) * 0.5 * (1 - erf((w - p[2]) / (p[3] * Math.SQRT2)));
    return [v, v, v];
  });
}
function poly4(x: number, y: number, p: number[]): number {
  const x2 = x * x, y2 = y * y;
  return p[1] * x + p[2] * y + p[3] * x2 + p[4] * y2 + p[5] * x * y + p[6] * x2 * x + p[7] * y2 * y + p[8] * x2 * y + p[9] * x * y2
    + p[10] * x2 * x2 + p[11] * y2 * y2 + p[12] * x2 * x * y + p[13] * x2 * y2 + p[14] * x * y2 * y;
}

export interface TCLut { size: number; data: Float32Array }

/** Chromaticity → raw table: spectra(xy) · sensitivity, with adaptation and input gamut compression baked in. */
export function buildTCLut(film: Profile, r: Recipe): TCLut {
  const { hanatos: H, wavelengths } = spectral(), N = wavelengths.length, size = H.w;
  let sens = filmSensitivity(film, r);
  const ref = film.info.referenceIlluminant, white = illuminantXY(ref), a = film.data.raw;
  if (r.spectral.window && a.window.length) sens = weightedNormalize(sens, illuminant(ref), bandpassWindow(a.window));
  if (r.spectral.blur > 0) sens = blurAdjoint(sens, r.spectral.blur);
  const flat = new Float64Array(N * 3);
  sens.forEach((s, w) => { flat[w * 3] = s[0]; flat[w * 3 + 1] = s[1]; flat[w * 3 + 2] = s[2]; });
  let lut = new Float64Array(size * size * 3);
  for (let o = 0; o < size * size; o++) {
    let x = 0, y = 0, z = 0;
    for (let w = 0, s = o * H.ch; w < N; w++, s++) { const v = H.data[s]; x += v * flat[w * 3]; y += v * flat[w * 3 + 1]; z += v * flat[w * 3 + 2]; }
    lut[o * 3] = x; lut[o * 3 + 1] = y; lut[o * 3 + 2] = z;
  }
  if (r.spectral.surface && a.surface.length) {
    const c = tri2quad(...white), warp = a.surface[0].length >= 16;
    for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) {
      const u = i / (size - 1), v = j / (size - 1), xy = quad2tri(u, v);
      for (let k = 0; k < 3; k++) {
        const p = a.surface[k] as number[];
        let t: XY = [u, v];
        if (warp) {
          const dx = xy[0] - white[0], dy = xy[1] - white[1], s = 1 / (1 + p[p.length - 1] * Math.hypot(dx, dy));
          t = tri2quad(white[0] + dx * s, white[1] + dy * s);
        }
        const raw = poly4(t[0] - c[0], t[1] - c[1], p);
        lut[(i * size + j) * 3 + k] *= Math.pow(2, raw / Math.sqrt(1 + (raw / 2) ** 2));
      }
    }
  }
  if (r.inputGamut.active) {
    const spec = { ...r.inputGamut, lightness: [0, 0, 0] as V3, lightnessActive: false }, out = new Float64Array(lut.length), n = size - 1;
    for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) {
      const q = tri2quad(...compressXY(quad2tri(i / n, j / n), white, spec));
      const ci = q[0] * n, cj = q[1] * n, i0 = Math.floor(ci), j0 = Math.floor(cj), i1 = Math.min(i0 + 1, n), j1 = Math.min(j0 + 1, n);
      const fi = ci - i0, fj = cj - j0, d = (i * size + j) * 3;
      for (let k = 0; k < 3; k++) {
        out[d + k] = (1 - fi) * ((1 - fj) * lut[(i0 * size + j0) * 3 + k] + fj * lut[(i0 * size + j1) * 3 + k])
          + fi * ((1 - fj) * lut[(i1 * size + j0) * 3 + k] + fj * lut[(i1 * size + j1) * 3 + k]);
      }
    }
    lut = out;
  }
  return { size, data: Float32Array.from(lut) };
}

/** Blurring every spectrum with a reflected kernel equals applying the kernel's transpose to the sensitivities. */
function blurAdjoint(sens: number[][], sigma: number): number[][] {
  const n = sens.length, rad = Math.floor(4 * sigma + 0.5), k: number[] = [];
  let t = 0;
  for (let i = -rad; i <= rad; i++) { const v = Math.exp(-0.5 * (i / sigma) ** 2); k.push(v); t += v; }
  const refl = (i: number) => { let m = ((i % (2 * n)) + 2 * n) % (2 * n); if (m >= n) m = 2 * n - 1 - m; return m; };
  const out = sens.map(() => [0, 0, 0]);
  for (let w = 0; w < n; w++) for (let i = -rad; i <= rad; i++) for (let c = 0; c < 3; c++) out[refl(w + i)][c] += (sens[w][c] * k[i + rad]) / t;
  return out;
}

export interface Exposer {
  /** RGB → XYZ (illuminant-adapted) for the table path, or RGB → raw for the matrix path. */
  matrix: M3;
  lut: TCLut | null;
  expose(rgb: V3): V3;
}

export function makeExposer(film: Profile, r: Recipe, space: string, lut?: TCLut | null): Exposer {
  const ref = film.info.referenceIlluminant;
  if (r.spectral.method === 'mallett2019') {
    const sens = filmSensitivity(film, r), illu = illuminant(ref), B = spectral().mallett;
    let mid = 0;
    const m: M3 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    sens.forEach((s, w) => {
      for (let o = 0; o < 3; o++) for (let i = 0; i < 3; i++) m[o][i] += B[w][i] * illu[w] * s[o];
      mid += illu[w] * 0.184 * s[1];
    });
    const matrix = mulM(m.map((x) => x.map((v) => v / mid)) as M3, rgbToRGB(space, 'sRGB'));
    return { matrix, lut: null, expose: (rgb) => mulV(matrix, rgb) };
  }
  const matrix = rgbToXYZ(space, illuminantXY(ref), 'CAT16'), table = lut ?? buildTCLut(film, r);
  return {
    matrix, lut: table,
    expose(rgb) {
      const v = mulV(matrix, rgb), b = v[0] + v[1] + v[2], d = Math.max(b, 1e-10), q = tri2quad(v[0] / d, v[1] / d);
      const o = sampleCubic2D(table.data, table.size, q[0], q[1]);
      return [o[0] * b, o[1] * b, o[2] * b];
    },
  };
}

/* ---------- printing ---------- */
export interface MidgrayDensity { mid: number[]; comp: number[] | null }

/** Spectral density of an 18.4 % grey card, used to balance print and scanner exposure. */
export function midgrayDensity(film: Profile, r: Recipe, lut?: TCLut | null): MidgrayDensity {
  const e = makeExposer(film, r, 'sRGB', lut), { logExposure, densityCurves, channelDensity, baseDensity } = film.data;
  const x = logExposure.map((v) => v / r.curve.gamma);
  const run = (g: number) => {
    const raw = e.expose([g, g, g]);
    const d = raw.map((v, c) => interp(Math.log10(v + 1e-10), x, densityCurves.map((k) => k[c])));
    return channelDensity.map((k, w) => d[0] * k[0] + d[1] * k[1] + d[2] * k[2] + baseDensity[w]);
  };
  return { mid: run(0.184), comp: r.enlarger.compensate ? run(0.184 * 2 ** r.camera.ev) : null };
}

const dichroics = () => spectral().wavelengths.map((w) => [
  0.5 * -erf((w - 607) / 8) + 0.5,
  0.5 * (w <= 550 ? -erf((w - 500) / 8) : erf((w - 610) / 8)) + 0.5,
  0.5 * erf((w - 516) / 12) + 0.5,
]);
export function enlargerLight(source: number[], cmy: V3): number[] {
  const t = cmy.map((c) => 1 - pow10(-c / 100));
  return dichroics().map((d, w) => source[w] * (1 - (1 - d[0]) * t[0]) * (1 - (1 - d[1]) * t[1]) * (1 - (1 - d[2]) * t[2]));
}

/** Σ 10^-D(λ)·light(λ)·response(λ) with NaN samples treated as zero. */
function integrate(density: number[], light: number[], response: number[][]): V3 {
  const o: V3 = [0, 0, 0];
  for (let w = 0; w < response.length; w++) {
    const l = pow10(-density[w]) * light[w];
    if (Number.isNaN(l)) continue;
    o[0] += l * response[w][0]; o[1] += l * response[w][1]; o[2] += l * response[w][2];
  }
  return o;
}

export interface DensityMap {
  (cmy: ArrayLike<number>): V3;
  /** Samples the mapping on an n³ grid (x fastest) for a 3D texture. */
  bake(n: number, min: V3, max: V3): Float32Array;
}

/** Precomputes a CMY density → log10 response mapping. */
function densityMapper(cd: number[][], bd: number[], light: number[], response: number[][], gain: V3, bias: V3): DensityMap {
  const rows: number[] = [];
  for (let w = 0; w < response.length; w++) {
    const l = pow10(-bd[w]) * light[w], k = cd[w];
    if (Number.isNaN(l + k[0] + k[1] + k[2])) continue;
    rows.push(-k[0] * Math.LN10, -k[1] * Math.LN10, -k[2] * Math.LN10, l * response[w][0], l * response[w][1], l * response[w][2]);
  }
  const t = Float64Array.from(rows), W = t.length / 6;
  const end = (v: number, i: number) => Math.log10(Math.max(v * gain[i] + bias[i], 0) + 1e-10);
  const map = (d: ArrayLike<number>): V3 => {
    let a = 0, b = 0, c = 0;
    for (let i = 0; i < t.length; i += 6) {
      const e = Math.exp(d[0] * t[i] + d[1] * t[i + 1] + d[2] * t[i + 2]);
      a += e * t[i + 3]; b += e * t[i + 4]; c += e * t[i + 5];
    }
    return [end(a, 0), end(b, 1), end(c, 2)];
  };
  const bake = (n: number, min: V3, max: V3): Float32Array => {
    // exp(a+b+c) factorizes per axis, so the grid only needs three small tables.
    const axis = [0, 1, 2].map((k) => {
      const e = new Float64Array(n * W);
      for (let i = 0; i < n; i++) for (let w = 0; w < W; w++) e[i * W + w] = Math.exp((min[k] + ((max[k] - min[k]) * i) / (n - 1)) * t[w * 6 + k]);
      return e;
    });
    const out = new Float32Array(n * n * n * 4), yz = new Float64Array(W * 3);
    let o = 0;
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) {
      for (let w = 0; w < W; w++) {
        const e = axis[2][z * W + w] * axis[1][y * W + w];
        yz[w * 3] = e * t[w * 6 + 3]; yz[w * 3 + 1] = e * t[w * 6 + 4]; yz[w * 3 + 2] = e * t[w * 6 + 5];
      }
      for (let x = 0; x < n; x++, o += 4) {
        let a = 0, b = 0, c = 0;
        for (let w = 0, i = x * W, j = 0; w < W; w++, i++, j += 3) { const e = axis[0][i]; a += e * yz[j]; b += e * yz[j + 1]; c += e * yz[j + 2]; }
        out[o] = end(a, 0); out[o + 1] = end(b, 1); out[o + 2] = end(c, 2); out[o + 3] = 1;
      }
    }
    return out;
  };
  return Object.assign(map, { bake });
}

/** Film CMY density → log10 exposure on paper. */
export function printExposureMap(film: Profile, print: Profile, r: Recipe, mid: MidgrayDensity): DensityMap {
  const sens = sensitivityOf(print), src = illuminant(r.enlarger.illuminant), E = r.enlarger;
  const light = enlargerLight(src, [E.neutralC, E.neutralM + E.shiftM, E.neutralY + E.shiftY]);
  const factor = (d: number[]) => {
    const v = integrate(d, light, sens).map((x) => Math.log(Math.max(x, 1e-10)));
    return 1 / Math.exp((v[0] + v[1] + v[2]) / 3);
  };
  const fm = factor(mid.mid), fc = mid.comp ? factor(mid.comp) : 1;
  const f = E.compensate ? (E.normalize ? fc : fc / fm) : E.normalize ? fm : 1;
  let bias: V3 = [0, 0, 0];
  if (E.preflash > 0) {
    const pl = enlargerLight(src, [E.neutralC, E.neutralM + E.preflashM, E.neutralY + E.preflashY]);
    bias = integrate(film.data.baseDensity, pl, sens).map((v) => v * E.preflash) as V3;
  }
  return densityMapper(film.data.channelDensity, film.data.baseDensity, light, sens, [f, f, f], bias);
}

/** CMY density → log10 XYZ under the viewing illuminant. */
export function viewingMap(p: Profile): DensityMap {
  const illu = illuminant(p.info.viewingIlluminant), cmfs = spectral().cmfs;
  let n = 0;
  illu.forEach((v, w) => { n += v * cmfs[w][1]; });
  return densityMapper(p.data.channelDensity, p.data.baseDensity, illu, cmfs, [1 / n, 1 / n, 1 / n], [0, 0, 0]);
}

/** CMY density → log10 band transmittance for a set of normalized band weights. */
export function bandMap(p: Profile, weights: number[][], inv: V3): DensityMap {
  return densityMapper(p.data.channelDensity, p.data.baseDensity, weights.map(() => 1), weights, inv, [0, 0, 0]);
}

export function viewingWhite(p: Profile): { xyz: V3; xy: XY } {
  const illu = illuminant(p.info.viewingIlluminant), c = spectral().cmfs, s: V3 = [0, 0, 0];
  illu.forEach((v, w) => { for (let k = 0; k < 3; k++) s[k] += v * c[w][k]; });
  const xyz: V3 = [s[0] / s[1], 1, s[2] / s[1]];
  return { xyz, xy: xyzToXY(xyz) };
}

/* ---------- black and white references ---------- */
export interface BWCorrection { filmGain: number; printGain: number; m: number; q: number; active: boolean }

export function blackWhiteCorrection(film: Profile, print: Profile, r: Recipe, toPaper: DensityMap | null): BWCorrection {
  const s = r.scanner, none = { filmGain: 1, printGain: 1, m: 1, q: 0, active: false };
  if (!s.blackOn && !s.whiteOn) return none;
  const solve = (yW: number, yB: number) => {
    const w = s.whiteOn ? decodeCCTF(s.white, 'sRGB') : yW, b = s.blackOn ? decodeCCTF(s.black, 'sRGB') : yB;
    const m = (w - b) / (yW - yB + 1e-10), q = b - m * yB;
    return { m, q, mid: (0.184 - q) / m };
  };
  const mean = (p: Profile) => p.data.densityCurves.map((d) => nanMean(d));
  if (r.scanFilm) {
    if (film.info.type !== 'positive') return none;
    const y = viewingMap(film), { max } = nanExtent(film.data.densityCurves);
    const c = solve(pow10(y([0, 0, 0])[1]), pow10(y(max)[1]));
    const dc = mean(film).map((v) => -v), base = nanMean(film.data.baseDensity), E = film.data.logExposure;
    const at = (d: number) => -interp(-(d - base), dc, E);
    return { filmGain: 1 / pow10(at(-Math.log10(c.mid)) - at(-Math.log10(0.184))), printGain: 1, m: c.m, q: c.q, active: true };
  }
  if (print.info.type !== 'negative' || !toPaper) return none;
  const y = viewingMap(print), { max } = nanExtent(film.data.densityCurves), E = print.data.logExposure;
  const develop = (e: V3) => map3((c) => interp(e[c], E, print.data.densityCurves.map((k) => k[c])));
  const lum = (cmy: V3) => pow10(y(develop(toPaper(cmy)))[1]);
  const c = solve(lum(max), lum([-0.03, -0.03, -0.03]));
  const dc = mean(print), base = nanMean(print.data.baseDensity), at = (d: number) => interp(d - base, dc, E);
  return { filmGain: 1, printGain: pow10(at(-Math.log10(c.mid)) - at(-Math.log10(0.184))), m: c.m, q: c.q, active: true };
}

export const paperBlurOnFilm = (r: Recipe): number => {
  const lens = Math.max(r.enlarger.lensBlurUM, 0), paper = Math.max(r.enlarger.paperBlurUM, 0);
  return Math.hypot(lens, (paper * r.camera.formatMM) / r.enlarger.printLongEdgeMM);
};
