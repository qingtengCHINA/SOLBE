import { IDENTITY, type M3, type V3, clamp, invert, mulM, mulV, spow } from './math';
import { colorSpace, spectral, xyToXYZ } from './data';

const CAT = {
  CAT02: [[0.7328, 0.4296, -0.1624], [-0.7036, 1.6975, 0.0061], [0.003, 0.0136, 0.9834]] as M3,
  CAT16: [[0.401288, 0.650173, -0.051461], [-0.250268, 1.204414, 0.045854], [-0.002079, 0.048952, 0.953127]] as M3,
  Bradford: [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]] as M3,
};
export type CatName = keyof typeof CAT;
export type XY = [number, number];

export const xyzToXY = (v: V3): XY => { const s = v[0] + v[1] + v[2]; return Math.abs(s) < 1e-15 ? [0, 0] : [v[0] / s, v[1] / s]; };

/** Von Kries adaptation between two white points. */
export function adaptation(from: V3, to: V3, cat: CatName = 'CAT02'): M3 {
  const m = CAT[cat], a = mulV(m, from), b = mulV(m, to);
  const dm = m.map((r, i) => r.map((x) => x * (a[i] !== 0 ? b[i] / a[i] : 0))) as M3;
  return mulM(invert(m), dm);
}
const adaptXY = (a: XY, b: XY, cat: CatName) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-15 ? IDENTITY : adaptation(xyToXYZ(...a), xyToXYZ(...b), cat);

export const rgbToXYZ = (name: string, illu: XY, cat: CatName = 'CAT02'): M3 =>
  mulM(adaptXY(colorSpace(name).whiteXY, illu, cat), colorSpace(name).rgbToXYZ);
export const xyzToRGB = (name: string, illu: XY, cat: CatName = 'CAT02'): M3 =>
  mulM(colorSpace(name).xyzToRGB, adaptXY(illu, colorSpace(name).whiteXY, cat));
export function rgbToRGB(from: string, to: string, cat: CatName = 'CAT02'): M3 {
  if (from === to) return IDENTITY;
  const a = colorSpace(from), b = colorSpace(to);
  return mulM(b.xyzToRGB, mulM(adaptation(a.whiteXYZ, b.whiteXYZ, cat), a.rgbToXYZ));
}

/* ---------- transfer functions ---------- */
export function encodeCCTF(v: number, space: string): number {
  switch (space) {
    case 'ACES2065-1': case 'ACEScg': return v;
    case 'ProPhoto RGB': return v < 1 / 512 ? v * 16 : spow(v, 1 / 1.8);
    case 'ITU-R BT.2020': return v < 0.018 ? v * 4.5 : 1.099 * spow(v, 0.45) - 0.099;
    default: return v <= 0.0031308 ? v * 12.92 : 1.055 * spow(v, 1 / 2.4) - 0.055;
  }
}
export function decodeCCTF(v: number, space: string): number {
  switch (space) {
    case 'ACES2065-1': case 'ACEScg': return v;
    case 'ProPhoto RGB': return v < 16 / 512 ? v / 16 : spow(v, 1.8);
    case 'ITU-R BT.2020': return v < 1.099 * 0.018 ** 0.45 - 0.099 ? v / 4.5 : spow((v + 0.099) / 1.099, 1 / 0.45);
    default: return v <= 0.0031308 * 12.92 ? v / 12.92 : spow((v + 0.055) / 1.055, 2.4);
  }
}
/** Integer id used by the shaders. */
export const cctfId = (space: string) =>
  space === 'ACES2065-1' || space === 'ACEScg' ? 0 : space === 'ProPhoto RGB' ? 2 : space === 'ITU-R BT.2020' ? 3 : 1;

/* ---------- illuminants ---------- */
export function illuminant(name: string): number[] {
  const d = spectral();
  if (d.illuminants[name]) return d.illuminants[name];
  const t = name.startsWith('BB') ? Number(name.slice(2)) : NaN;
  if (!(t > 0)) return d.illuminants['D55'];
  const v = d.wavelengths.map((w) => { const l = w * 1e-9; return 1 / (l ** 5 * (Math.exp(0.014387768775039337 / (l * t)) - 1)); });
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return v.map((x) => x / mean);
}
export function illuminantXY(name: string): XY {
  const i = illuminant(name), c = spectral().cmfs, s: V3 = [0, 0, 0];
  for (let w = 0; w < i.length; w++) for (let k = 0; k < 3; k++) s[k] += i[w] * c[w][k];
  return xyzToXY(s);
}

/* ---------- gamut compression ---------- */
export interface GamutSpec { active: boolean; algorithm: string; knee: V3; lightness: V3; lightnessActive: boolean }

export const tri2quad = (x: number, y: number): XY => [clamp((1 - x) * (1 - x), 0, 1), clamp(y / Math.max(1 - x, 1e-10), 0, 1)];
export const quad2tri = (x: number, y: number): XY => { const s = Math.sqrt(Math.max(x, 0)); return [1 - s, y * s]; };

export function reinhardKnee(d: number, [threshold, limit, power]: V3): number {
  if (limit <= threshold + 1e-9) return Math.min(d, limit);
  if (!(d > threshold)) return d;
  const scale = limit - threshold, x = (d - threshold) / scale, p = Math.max(power, 1e-6);
  return threshold + (scale * x) / Math.pow(1 + Math.pow(x, p), 1 / p);
}

let locusCache: XY[] | null = null;
function locus(): XY[] {
  if (locusCache) return locusCache;
  const p = spectral().cmfs.slice(0, 65).map((c): XY => { const t = Math.max(c[0] + c[1] + c[2], 1e-12); return [c[0] / t, c[1] / t]; });
  p.push(p[0]);
  return (locusCache = p);
}
function insideLocus(x: number, y: number): boolean {
  const p = locus();
  let inside = false;
  for (let i = 0; i < p.length - 1; i++) {
    const [ax, ay] = p[i], [bx, by] = p[i + 1];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
function rayDistance(o: XY, d: XY): number {
  const p = locus();
  let t0 = Infinity;
  for (let k = 0; k < p.length - 1; k++) {
    const ex = p[k + 1][0] - p[k][0], ey = p[k + 1][1] - p[k][1], den = d[0] * ey - d[1] * ex;
    if (Math.abs(den) <= 1e-12) continue;
    const ox = o[0] - p[k][0], oy = o[1] - p[k][1];
    const t = (-ox * ey + oy * ex) / den, s = (-ox * d[1] + oy * d[0]) / den;
    if (t > 1e-9 && s >= 0 && s <= 1 && t < t0) t0 = t;
  }
  return t0;
}

const OK1: M3 = [[0.8189330101, 0.3618667424, -0.1288597137], [0.0329845436, 0.9293118715, 0.0361456387], [0.0482003018, 0.2643662691, 0.633851707]];
const OK2: M3 = [[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]];
const OK1i = invert(OK1), OK2i = invert(OK2);
export const xyzToOklab = (v: V3): V3 => { const l = mulV(OK1, v); return mulV(OK2, [spow(l[0], 1 / 3), spow(l[1], 1 / 3), spow(l[2], 1 / 3)]); };
export const oklabToXYZ = (v: V3): V3 => { const l = mulV(OK2i, v); return mulV(OK1i, [l[0] ** 3, l[1] ** 3, l[2] ** 3]); };
const K1 = 0.206, K2 = 0.03, K3 = (1 + K1) / (1 + K2);
const LrToL = (r: number) => (r * (r + K1)) / (K3 * (r + K2));
export const LToLr = (L: number) => { const t = K3 * L - K1; return 0.5 * (t + Math.sqrt(t * t + 4 * K2 * K3 * L)); };

const JM: M3 = [[0.41478972, 0.579999, 0.014648], [-0.20151, 1.120649, 0.0531008], [-0.0166008, 0.2648, 0.6684799]];
const JI: M3 = [[0.5, 0.5, 0], [3.524, -4.066708, 0.542708], [0.199076, 1.096799, -1.295875]];
const JMi = invert(JM), JIi = invert(JI);
const M1 = 0.1593017578125, M2 = 134.034375, C1 = 0.8359375, C2 = 18.8515625, C3 = 18.6875, D0 = 1.6295499532821566e-11;
const pqE = (c: number) => { const y = spow(c / 10000, M1); return spow((C1 + C2 * y) / (1 + C3 * y), M2); };
const pqD = (n: number) => { const v = spow(n, 1 / M2); return 10000 * spow(Math.max(0, v - C1) / (C2 - C3 * v), 1 / M1); };
export function xyzToJzazbz(v: V3): V3 {
  const l = mulV(JM, [1.15 * v[0] - 0.15 * v[2], 0.66 * v[1] + 0.34 * v[0], v[2]]);
  const i = mulV(JI, [pqE(l[0]), pqE(l[1]), pqE(l[2])]);
  return [(0.44 * i[0]) / (1 - 0.56 * i[0]) - D0, i[1], i[2]];
}
export function jzazbzToXYZ(j: V3): V3 {
  const q = j[0] + D0, l = mulV(JIi, [q / (0.44 + 0.56 * q), j[1], j[2]]);
  const p = mulV(JMi, [pqD(l[0]), pqD(l[1]), pqD(l[2])]);
  const x = (p[0] + 0.15 * p[2]) / 1.15;
  return [x, (p[1] - 0.34 * x) / 0.66, p[2]];
}

export interface Cam16 { d: V3; n: number; fL: number; nBB: number; z: number; aW: number }
const CAT16i = invert(CAT.CAT16);
const camF = (v: number, fL: number) => { const f = spow((fL * Math.abs(v)) / 100, 0.42); return (400 * Math.sign(v) * f) / (27.13 + f) + 0.1; };
const camI = (v: number, fL: number) => { const m = v - 0.1, a = Math.abs(m); return ((Math.sign(m) * 100) / fL) * spow((27.13 * a) / (400 - a), 1 / 0.42); };
export function cam16Context(white: V3): Cam16 {
  const w: V3 = [white[0] * 100, white[1] * 100, white[2] * 100], rgb = mulV(CAT.CAT16, w), LA = 64;
  const D = clamp(1 - (1 / 3.6) * Math.exp((-LA - 42) / 92), 0, 1), n = 20 / w[1];
  const k4 = (1 / (5 * LA + 1)) ** 4;
  const fL = 0.2 * k4 * 5 * LA + 0.1 * (1 - k4) ** 2 * Math.cbrt(5 * LA);
  const nBB = 0.725 * spow(1 / n, 0.2);
  const d = rgb.map((c) => (D * w[1]) / c + 1 - D) as V3;
  const a = rgb.map((c, i) => camF(c * d[i], fL));
  return { d, n, fL, nBB, z: 1.48 + Math.sqrt(n), aW: (2 * a[0] + a[1] + 0.05 * a[2] - 0.305) * nBB };
}
export const cam16Scale = (c: Cam16) => Math.pow(1.64 - Math.pow(0.29, c.n), 0.73);
export function xyzToCam16(xyz: V3, x: Cam16): V3 {
  const r = mulV(CAT.CAT16, xyz).map((c, i) => camF(c * 100 * x.d[i], x.fL));
  const a = r[0] - (12 * r[1]) / 11 + r[2] / 11, b = (r[0] + r[1] - 2 * r[2]) / 9;
  const h = Math.atan2(b, a), e = 0.25 * (Math.cos(2 + (h < 0 ? h + 2 * Math.PI : h)) + 3.8);
  const J = 100 * spow(((2 * r[0] + r[1] + 0.05 * r[2] - 0.305) * x.nBB) / x.aW, 0.69 * x.z);
  const den = r[0] + r[1] + 1.05 * r[2], t = den !== 0 ? ((50000 / 13) * x.nBB * e * Math.hypot(a, b)) / den : 0;
  const M = spow(t, 0.9) * spow(J / 100, 0.5) * cam16Scale(x) * spow(x.fL, 0.25);
  const m = Math.log1p(0.0228 * M) / 0.0228;
  return [(1.7 * J) / (1 + 0.007 * J), m * Math.cos(h), m * Math.sin(h)];
}
export function cam16ToXYZ(j: V3, x: Cam16): V3 {
  const J = j[0] / (1 + 0.007 * (100 - j[0])), mp = Math.hypot(j[1], j[2]), M = (Math.exp(0.0228 * mp) - 1) / 0.0228;
  let h = Math.atan2(j[2], j[1]);
  if (h < 0) h += 2 * Math.PI;
  const t = spow(M / spow(x.fL, 0.25) / (Math.sqrt(Math.max(J, 2.22e-16) / 100) * cam16Scale(x)), 1 / 0.9);
  const e = 0.25 * (Math.cos(2 + h) + 3.8), p2 = (x.aW * spow(J / 100, 1 / (0.69 * x.z))) / x.nBB + 0.305, p3 = 1.05;
  const s = Math.sin(h), c = Math.cos(h), nv = p2 * (2 + p3) * (460 / 1403);
  let a = 0, b = 0;
  if (t !== 0) {
    const p1 = ((50000 / 13) * x.nBB * e) / t;
    if (Math.abs(s) >= Math.abs(c)) {
      b = nv / (p1 / s + ((2 + p3) * (220 / 1403) * c) / s - 27 / 1403 + p3 * (6300 / 1403)); a = (b * c) / s;
    } else {
      a = nv / (p1 / c + (2 + p3) * (220 / 1403) - ((27 / 1403 - p3 * (6300 / 1403)) * s) / c); b = (a * s) / c;
    }
  }
  const rgb = [460 * p2 + 451 * a + 288 * b, 460 * p2 - 891 * a - 261 * b, 460 * p2 - 220 * a - 6300 * b].map((v, i) => camI(v / 1403, x.fL) / x.d[i]);
  return mulV(CAT16i, rgb).map((v) => v / 100) as V3;
}

export interface CMaxTable { nL: number; nH: number; lMin: number; lMax: number; data: Float32Array }
export const CMAX_L = 64, CMAX_H = 720;
function bisectTable(lMin: number, lMax: number, upper: number, inside: (L: number, a: number, b: number) => boolean): CMaxTable {
  const data = new Float32Array(CMAX_L * CMAX_H);
  for (let i = 0; i < CMAX_L; i++) {
    const L = lMin + (i * (lMax - lMin)) / (CMAX_L - 1);
    for (let j = 0; j < CMAX_H; j++) {
      const h = -Math.PI + (j * 2 * Math.PI) / CMAX_H, c = Math.cos(h), s = Math.sin(h);
      let lo = 0, hi = upper;
      for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (inside(L, m * c, m * s)) lo = m; else hi = m; }
      data[i * CMAX_H + j] = lo;
    }
  }
  return { nL: CMAX_L, nH: CMAX_H, lMin, lMax, data };
}
export function lookupCMax(t: CMaxTable, L: number, h: number): number {
  const x = (h + Math.PI) / ((2 * Math.PI) / t.nH), xf = Math.floor(x), h0 = ((xf % t.nH) + t.nH) % t.nH, h1 = (h0 + 1) % t.nH, fh = x - xf;
  const y = ((clamp(L, t.lMin, t.lMax) - t.lMin) / (t.lMax - t.lMin)) * (t.nL - 1), l0 = clamp(Math.floor(y), 0, t.nL - 2), fl = y - l0;
  const v = (a: number, b: number) => t.data[a * t.nH + b];
  return (v(l0, h0) * (1 - fh) + v(l0, h1) * fh) * (1 - fl) + (v(l0 + 1, h0) * (1 - fh) + v(l0 + 1, h1) * fh) * fl;
}

let inputTable: CMaxTable | null = null;
export function compressXY(xy: XY, white: XY, s: GamutSpec): XY {
  if (!s.active) return xy;
  if (s.algorithm === 'xy') {
    const dx = xy[0] - white[0], dy = xy[1] - white[1], dist = Math.hypot(dx, dy);
    if (dist < 1e-9) return xy;
    const dir: XY = [dx / dist, dy / dist], edge = rayDistance(white, dir);
    const d = reinhardKnee(dist / Math.max(edge, 1e-12), s.knee) * edge;
    return [white[0] + dir[0] * d, white[1] + dir[1] * d];
  }
  if (s.algorithm === 'oklch') {
    inputTable ??= bisectTable(0.05, 1, 0.5, (L, a, b) => insideLocus(...xyzToXY(oklabToXYZ([L, a, b]))));
    const lab = xyzToOklab(xyToXYZ(...xy)), C = Math.hypot(lab[1], lab[2]), h = Math.atan2(lab[2], lab[1]);
    const m = Math.max(lookupCMax(inputTable, lab[0], h), 1e-9), c = reinhardKnee(C / m, s.knee) * m;
    const v = oklabToXYZ([lab[0], c * Math.cos(h), c * Math.sin(h)]), t = Math.max(v[0] + v[1] + v[2], 1e-12);
    return [v[0] / t, v[1] / t];
  }
  return xy;
}

const outputTables = new Map<string, CMaxTable>();
export function outputCMax(algo: string, space: string): CMaxTable {
  const key = `${algo}|${space}`;
  const hit = outputTables.get(key);
  if (hit) return hit;
  const cs = colorSpace(space), ctx = algo === 'cam16ucs' ? cam16Context(cs.whiteXYZ) : null;
  const toXYZ = (L: number, a: number, b: number): V3 => {
    if (algo === 'oklrab') return oklabToXYZ([LrToL(L), a, b]);
    if (algo === 'jzazbz') return jzazbzToXYZ([L, a, b]).map((v) => v / 100) as V3;
    return ctx ? cam16ToXYZ([L, a, b], ctx) : oklabToXYZ([L, a, b]);
  };
  const [lo, hi, up] = algo === 'jzazbz' ? [0.002, 0.18, 0.3] : algo === 'cam16ucs' ? [1, 110, 150] : [0.02, 1, 0.5];
  const t = bisectTable(lo, hi, up, (L, a, b) => mulV(cs.xyzToRGB, toXYZ(L, a, b)).every((c) => c >= -1e-6 && c <= 1 + 1e-6));
  outputTables.set(key, t);
  return t;
}
export const gamutWhite = (algo: string, space: string) => {
  const w = colorSpace(space).whiteXYZ;
  if (algo === 'jzazbz') return xyzToJzazbz([w[0] * 100, w[1] * 100, w[2] * 100])[0];
  return algo === 'cam16ucs' ? xyzToCam16(w, cam16Context(w))[0] : 1;
};

/** Output-side gamut compression for one linear RGB value (reference path). */
export function compressRGB(rgb: V3, space: string, s: GamutSpec): V3 {
  if (!s.active || s.algorithm === 'off') return rgb;
  if (s.algorithm === 'aces_rgc') {
    const a = Math.max(...rgb);
    return a > 1e-12 ? (rgb.map((c) => a * (1 - reinhardKnee((a - c) / a, s.knee))) as V3) : rgb;
  }
  const cs = colorSpace(space), xyz = mulV(cs.rgbToXYZ, rgb), t = outputCMax(s.algorithm, space);
  const ctx = s.algorithm === 'cam16ucs' ? cam16Context(cs.whiteXYZ) : null;
  const jz = s.algorithm === 'jzazbz';
  const lab = jz ? xyzToJzazbz(xyz.map((v) => v * 100) as V3) : ctx ? xyzToCam16(xyz, ctx) : xyzToOklab(xyz);
  const w = gamutWhite(s.algorithm, space);
  const L = s.lightnessActive ? reinhardKnee(lab[0] / w, s.lightness) * w : lab[0];
  const C = Math.hypot(lab[1], lab[2]), h = Math.atan2(lab[2], lab[1]);
  const m = Math.max(lookupCMax(t, s.algorithm === 'oklrab' ? LToLr(L) : L, h), 1e-9);
  const k = C > 1e-12 ? (reinhardKnee(C / m, s.knee) * m) / C : 0;
  const out: V3 = [L, lab[1] * k, lab[2] * k];
  const back = jz ? (jzazbzToXYZ(out).map((v) => v / 100) as V3) : ctx ? cam16ToXYZ(out, ctx) : oklabToXYZ(out);
  return mulV(cs.xyzToRGB, back);
}
