/** Temperature/tint as a chromatic adaptation of linear ProPhoto RGB. 5500 K with no tint is "as shot". */
import { type M3, type V3, IDENTITY, map3, mulM } from './math';
import { colorSpace, xyToXYZ } from './data';
import { adaptation } from './color';

export const NEUTRAL_TEMPERATURE = 5500;
/** Planckian locus (Krystek, CIE 1960 uv) with the tint applied perpendicular to it. */
export function planckianXY(T: number, tint: number): [number, number] {
  const at = (t: number): [number, number] => [
    (0.860117757 + 1.54118254e-4 * t + 1.28641212e-7 * t * t) / (1 + 8.42420235e-4 * t + 7.08145163e-7 * t * t),
    (0.317398726 + 4.22806245e-5 * t + 4.20481691e-8 * t * t) / (1 - 2.89741816e-5 * t + 1.61456053e-7 * t * t),
  ];
  let [u, v] = at(T);
  const a = at(T * 0.99), b = at(T * 1.01), du = b[0] - a[0], dv = b[1] - a[1], l = Math.hypot(du, dv), k = tint / 3000;
u += (dv / l) * k; v -= (du / l) * k; // positive tint assumes greener light, so the picture turns magenta
  const d = 2 * u - 8 * v + 4;
  return [(3 * u) / d, (2 * v) / d];
}
export function whiteBalance(temperature: number, tint: number, exposure: number): M3 {
  const g = 2 ** exposure;
  let m = IDENTITY;
  if (temperature !== NEUTRAL_TEMPERATURE || tint !== 0) {
    const cs = colorSpace('ProPhoto RGB'), W = xyToXYZ(...cs.whiteXY);
    const n = xyToXYZ(...planckianXY(NEUTRAL_TEMPERATURE, 0)), s = xyToXYZ(...planckianXY(temperature, tint));
    // The assumed illuminant is expressed relative to the working white, so 5500 K stays an exact identity.
    m = mulM(cs.xyzToRGB, mulM(adaptation(map3((c) => (W[c] * s[c]) / n[c]) as V3, W, 'CAT16'), cs.rgbToXYZ));
  }
  return m.map((r) => r.map((v) => v * g)) as M3;
}
