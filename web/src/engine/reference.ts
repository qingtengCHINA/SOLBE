/** Per-pixel double-precision path (no spatial or random effects). Used to verify the port and the GPU. */
import { type V3, interp, map3, mulV, nanExtent, transpose } from './math';
import type { Profile } from './data';
import { compressRGB, encodeCCTF, rgbToRGB, xyzToRGB } from './color';
import type { Recipe } from './params';
import { couplerMatrix, curvesBeforeCouplers, morphedPrintCurves, normalizedCurves } from './curves';
import { bandMap, blackWhiteCorrection, makeExposer, midgrayDensity, printExposureMap, viewingMap, viewingWhite } from './film';
import { balanceGain, bandWeights, invertT, scanLevels, scanSetup, toneCurve } from './scanner';

export type Tap = 'log_e_film' | 'cmy_film' | 'rgb_out';

export function referenceRender(input: ArrayLike<number>, film: Profile, print: Profile, r: Recipe, space = 'ProPhoto RGB', tap: Tap = 'rgb_out'): Float64Array {
  const n = input.length / 3, out = new Float64Array(n * 3), D = film.data;
  const exposer = makeExposer(film, r, space), mid = midgrayDensity(film, r, exposer.lut);
  const toPaper = r.scanFilm ? null : printExposureMap(film, print, r, mid);
  const bw = blackWhiteCorrection(film, print, r, toPaper);
  const gain = 2 ** r.camera.ev, positive = film.info.type === 'positive', curves = normalizedCurves(film), { max } = nanExtent(curves);
  const M = couplerMatrix(r.couplers), mt = transpose(M), before = r.couplers.active ? curvesBeforeCouplers(curves, D.logExposure, M, positive) : curves;
  const x = D.logExposure.map((v) => v / r.curve.gamma), col = (c: number[][]) => [0, 1, 2].map((k) => c.map((v) => v[k]));
  const first = col(curves), second = col(before);
  const spec = { active: r.output.gamut !== 'off', algorithm: r.output.gamut, knee: r.output.knee, lightness: r.output.lightnessKnee, lightnessActive: r.output.lightness };
  const finish = (v: V3) => compressRGB(v, r.output.space, spec).map((c) => encodeCCTF(c, r.output.space)) as V3;
  const cmyFilm: V3[] = [];
  for (let i = 0; i < n; i++) {
    const raw = exposer.expose([input[i * 3], input[i * 3 + 1], input[i * 3 + 2]]);
    const le = map3((c) => Math.log10(Math.max(raw[c] * gain * bw.filmGain, 0) + 1e-10));
    if (tap === 'log_e_film') { out.set(le, i * 3); continue; }
    let d = map3((c) => interp(le[c], x, first[c]));
    if (r.couplers.active) {
      const corr = mulV(mt, positive ? map3((c) => max[c] - d[c]) : d);
      d = map3((c) => interp(le[c] - corr[c], x, second[c]));
    }
    cmyFilm.push(d);
    if (tap === 'cmy_film') out.set(d, i * 3);
  }
  if (tap !== 'rgb_out') return out;
  if (toPaper) {
    const paper = col(morphedPrintCurves(print, r.paper)), see = viewingMap(print), white = viewingWhite(print), m = xyzToRGB(r.output.space, white.xy);
    cmyFilm.forEach((d, i) => {
      const e = toPaper(d).map((v) => Math.log10(10 ** v * r.enlarger.exposure * bw.printGain + 1e-10));
      let v = see(map3((c) => interp(e[c], print.data.logExposure, paper[c]))).map((k) => 10 ** k) as V3;
      if (bw.active) { const s = Math.min(Math.max(bw.m * v[1] + bw.q, 0), 1) / (v[1] + 1e-10); v = map3((c) => v[c] * s); }
      out.set(finish(mulV(m, v)), i * 3);
    });
    return out;
  }
  const s = scanSetup(film, r, mid.mid), { weights, inv } = bandWeights(s.spec), scan = bandMap(film, weights, inv);
  const T = cmyFilm.map((d) => scan(d).map((v) => 10 ** v) as V3), g = balanceGain(T.flat(), 3, s), lv = scanLevels(r, s, g);
  const m = rgbToRGB('sRGB', r.output.space);
  T.forEach((t, i) => {
    const u = invertT(t, s), v = toneCurve(map3((c) => Math.max(u[c] * g[c], 0) * s.colorGain[c]), s.tone);
    out.set(finish(mulV(m, map3((c) => Math.min(Math.max(v[c] * lv.m + lv.q, 0), 16)))), i * 3);
  });
  return out;
}
