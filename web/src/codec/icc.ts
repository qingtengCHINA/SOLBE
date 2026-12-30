/** Matrix/TRC ICC profiles: a small reader for imports and a v4 writer for exports. */
import { type M3, type V3, IDENTITY, invert, mulM, mulV } from '../engine/math';
import type { OutputSpace } from '../engine/params';
import { type Bytes, ascii, concat, text, u16be, u32be, view } from './bytes';

const D50: V3 = [0.9642, 1, 0.8249];
/** ProPhoto (ROMM) RGB primaries relative to D50. */
const PROPHOTO: M3 = [[0.7976749, 0.1351917, 0.0313534], [0.2880402, 0.7118741, 0.0000857], [0, 0, 0.82521]];
export const D50_TO_PROPHOTO = invert(PROPHOTO);
const BRADFORD: M3 = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]];
type Curve = (v: number) => number;
export interface ColorProfile { name: string; toWorking: M3; curves: [Curve, Curve, Curve] }

interface SpaceDef { name: string; xy: number[]; white: [number, number]; para: number[] }
/** `para` holds ICC parametric type 3 coefficients: g a b c d. */
export const SPACES: Record<OutputSpace | 'Adobe RGB', SpaceDef> = {
  sRGB: { name: 'sRGB IEC61966-2.1', xy: [0.64, 0.33, 0.3, 0.6, 0.15, 0.06], white: [0.3127, 0.329], para: [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045] },
  'Display P3': { name: 'Display P3', xy: [0.68, 0.32, 0.265, 0.69, 0.15, 0.06], white: [0.3127, 0.329], para: [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045] },
  'ITU-R BT.2020': { name: 'ITU-R BT.2020', xy: [0.708, 0.292, 0.17, 0.797, 0.131, 0.046], white: [0.3127, 0.329], para: [1 / 0.45, 1 / 1.099, 0.099 / 1.099, 1 / 4.5, 0.081] },
  'ProPhoto RGB': { name: 'ProPhoto RGB (ROMM)', xy: [0.7347, 0.2653, 0.1596, 0.8404, 0.0366, 0.0001], white: [0.3457, 0.3585], para: [1.8, 1, 0, 1 / 16, 0.03125] },
  ACEScg: { name: 'ACEScg (linear AP1)', xy: [0.713, 0.293, 0.165, 0.83, 0.128, 0.044], white: [0.32168, 0.33767], para: [1, 1, 0, 1, 0] },
  'Adobe RGB': { name: 'Adobe RGB (1998)', xy: [0.64, 0.33, 0.21, 0.71, 0.15, 0.06], white: [0.3127, 0.329], para: [563 / 256, 1, 0, 0, 0] },
};
const xyz = (x: number, y: number): V3 => [x / y, 1, (1 - x - y) / y];
/** RGB → XYZ under D50 and the Bradford adaptation used to get there. */
function colorants(s: SpaceDef): { m: M3; chad: M3 } {
  const p = [0, 1, 2].map((i) => xyz(s.xy[i * 2], s.xy[i * 2 + 1])), w = xyz(...s.white);
  const c: M3 = [0, 1, 2].map((r) => p.map((v) => v[r])) as M3, k = mulV(invert(c), w);
  const a = mulV(BRADFORD, w), b = mulV(BRADFORD, D50);
  const chad = mulM(invert(BRADFORD), [[b[0] / a[0], 0, 0], [0, b[1] / a[1], 0], [0, 0, b[2] / a[2]]].map((r, i) => BRADFORD[i].map((v) => v * r[i])) as M3);
  return { m: mulM(chad, c.map((r) => r.map((v, i) => v * k[i])) as M3), chad };
}
const parametric = ([g, a, b, c, d]: number[]): Curve => (v) => (v >= d ? Math.pow(Math.max(a * v + b, 0), g) : c * v);
export function spaceProfile(name: keyof typeof SPACES): ColorProfile {
  const s = SPACES[name], f = parametric(s.para);
  return { name: s.name, toWorking: name === 'ProPhoto RGB' ? IDENTITY : mulM(D50_TO_PROPHOTO, colorants(s).m), curves: [f, f, f] };
}

const s15 = (v: number) => u32be(Math.round(v * 65536) | 0);
export function writeICC(space: OutputSpace, linear = false): Bytes {
  const s = SPACES[space], { m, chad } = colorants(s);
  const pad = (b: Bytes) => (b.length % 4 ? concat(b, new Uint8Array(4 - (b.length % 4))) : b);
  const mluc = (t: string) => pad(concat(ascii('mluc'), u32be(0), u32be(1), u32be(12), ascii('enUS'), u32be(t.length * 2), u32be(28), [...t].flatMap((c) => u16be(c.charCodeAt(0)))));
  const xyzT = (v: ArrayLike<number>) => concat(ascii('XYZ '), u32be(0), s15(v[0]), s15(v[1]), s15(v[2]));
  const para = concat(ascii('para'), u32be(0), u16be(3), u16be(0), ...(linear ? [1, 1, 0, 1, 0] : s.para).map(s15));
  const col = (i: number) => xyzT([m[0][i], m[1][i], m[2][i]]);
  const tags: [string, Bytes][] = [
    ['desc', mluc(s.name + (linear && space !== 'ACEScg' ? ' linear' : ''))], ['cprt', mluc('CC0 - no copyright reserved')], ['wtpt', xyzT(D50)],
    ['chad', concat(ascii('sf32'), u32be(0), ...chad.flat().map(s15))], ['rXYZ', col(0)], ['gXYZ', col(1)], ['bXYZ', col(2)], ['rTRC', para], ['gTRC', para], ['bTRC', para],
  ];
  let off = 128 + 4 + tags.length * 12;
  const seen = new Map<Bytes, number>(), table: number[] = [], body: Bytes[] = [];
  for (const [sig, d] of tags) {
    if (!seen.has(d)) { seen.set(d, off); off += d.length; body.push(d); }
    table.push(...ascii(sig), ...u32be(seen.get(d)!), ...u32be(d.length));
  }
  const head = concat(u32be(off), new Uint8Array(4), u32be(0x04300000), ascii('mntrRGB XYZ '), [7, 234, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0], ascii('acsp'), new Uint8Array(24), u32be(1), ...D50.map(s15), new Uint8Array(48));
  head.set(u32be(1), 64); // relative colorimetric
  return concat(head.subarray(0, 128), u32be(tags.length), table, ...body);
}

export class UnsupportedProfile extends Error {}
/** Reads matrix/TRC (and grey) profiles. Throws for LUT-only profiles so the caller can fall back. */
export function readICC(b: Uint8Array): ColorProfile {
  const d = view(b), n = d.getUint32(128), tags = new Map<string, [number, number]>();
  for (let i = 0; i < n; i++) { const o = 132 + i * 12; tags.set(text(b, o, 4), [d.getUint32(o + 4), d.getUint32(o + 8)]); }
  const name = describe(b, d, tags.get('desc')) || 'ICC', cls = text(b, 16, 4);
  const curve = (tag: string): Curve => {
    const t = tags.get(tag);
    if (!t) throw new UnsupportedProfile(name);
    const o = t[0], type = text(b, o, 4);
    if (type === 'curv') {
      const c = d.getUint32(o + 8);
      if (c === 0) return (v) => v;
      if (c === 1) { const g = d.getUint16(o + 12) / 256; return (v) => Math.pow(Math.max(v, 0), g); }
      return (v) => { const x = Math.min(Math.max(v, 0), 1) * (c - 1), i = Math.min(Math.floor(x), c - 2), f = x - i; return (d.getUint16(o + 12 + i * 2) * (1 - f) + d.getUint16(o + 14 + i * 2) * f) / 65535; };
    }
    if (type !== 'para') throw new UnsupportedProfile(name);
    const kind = d.getUint16(o + 8), p = Array.from({ length: [1, 3, 4, 5, 7][kind] ?? 0 }, (_, i) => d.getInt32(o + 12 + i * 4) / 65536);
    const [g, a = 1, c = 0, e = 0, f = 0, h = 0, k = 0] = p;
    switch (kind) {
      case 0: return (v) => Math.pow(Math.max(v, 0), g);
      case 1: return (v) => (v >= -c / a ? Math.pow(Math.max(a * v + c, 0), g) : 0);
      case 2: return (v) => (v >= -c / a ? Math.pow(Math.max(a * v + c, 0), g) + e : e);
      case 3: return parametric([g, a, c, e, f]);
      case 4: return (v) => (v >= f ? Math.pow(Math.max(a * v + c, 0), g) + h : e * v + k);
      default: throw new UnsupportedProfile(name);
    }
  };
  if (cls === 'GRAY') { const k = curve('kTRC'); return { name, toWorking: IDENTITY, curves: [k, k, k] }; }
  if (cls !== 'RGB ' || !tags.has('rXYZ')) throw new UnsupportedProfile(name);
  const col = ['rXYZ', 'gXYZ', 'bXYZ'].map((t) => { const o = tags.get(t)![0]; return [8, 12, 16].map((k) => d.getInt32(o + k) / 65536); });
  const m = [0, 1, 2].map((r) => col.map((c) => c[r])) as M3;
  return { name, toWorking: mulM(D50_TO_PROPHOTO, m), curves: [curve('rTRC'), curve('gTRC'), curve('bTRC')] };
}
function describe(b: Uint8Array, d: DataView, t?: [number, number]): string {
  if (!t) return '';
  const o = t[0];
  if (text(b, o, 4) === 'desc') return text(b, o + 12, Math.max(d.getUint32(o + 8) - 1, 0));
  if (text(b, o, 4) !== 'mluc' || !d.getUint32(o + 8)) return '';
  const len = d.getUint32(o + 20), at = o + d.getUint32(o + 24);
  let s = '';
  for (let i = 0; i < len; i += 2) s += String.fromCharCode(d.getUint16(at + i));
  return s.replace(/\0+$/, '');
}
