/** Bundled spectral data and stock profiles (see public/engine/NOTICE.txt for licences). */
import type { M3, V3 } from './math';

export interface ColorSpaceSpec { name: string; rgbToXYZ: M3; xyzToRGB: M3; whiteXY: [number, number]; whiteXYZ: V3 }

export interface SpectralData {
  wavelengths: number[];
  cmfs: number[][];
  mallett: number[][];
  illuminants: Record<string, number[]>;
  spaces: Record<string, ColorSpaceSpec>;
  hanatos: { w: number; h: number; ch: number; data: Float32Array };
  neutralFilters: NeutralFilterDatabase;
}

export type NeutralFilterDatabase = Record<string, Record<string, Record<string, number[]>>>;

export interface ProfileInfo {
  stock: string; name: string; type: 'negative' | 'positive'; support: 'film' | 'paper';
  stage: 'filming' | 'printing'; use: 'still' | 'cine'; antihalation: string;
  targetPrint: string | null; referenceIlluminant: string; viewingIlluminant: string;
}

export interface Profile { info: ProfileInfo; data: ProfileData }
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface ProfileData {
  wavelengths: number[]; logSensitivity: number[][]; channelDensity: number[][];
  baseDensity: number[]; midscaleNeutralDensity: number[]; logExposure: number[];
  densityCurves: number[][]; densityCurvesLayers: number[][][];
  raw: any;
}

/** JSON null marks a missing sample. */
export const denull = (x: any): any => (Array.isArray(x) ? x.map(denull) : x === null || x === undefined ? NaN : x);

function halfToFloat(h: number): number {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
  if (e === 0) return s * f * 2 ** -24;
  if (e === 31) return f ? NaN : s * Infinity;
  return s * (1 + f / 1024) * 2 ** (e - 15);
}

export function parseHanatos(buf: ArrayBuffer): SpectralData['hanatos'] {
  const dv = new DataView(buf);
  if (dv.getUint32(0, false) !== 0x48533235) throw new Error('Invalid Hanatos spectra file');
  const w = dv.getUint32(4, true), h = dv.getUint32(8, true), ch = dv.getUint32(12, true);
  const src = new Uint16Array(buf, 16, w * h * ch);
  const table = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) table[i] = halfToFloat(i);
  const data = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) data[i] = table[src[i]];
  return { w, h, ch, data };
}

export const xyToXYZ = (x: number, y: number): V3 => { const d = Math.max(y, 1e-12); return [x / d, 1, (1 - x - y) / d]; };

export function buildSpectralData(tables: any, hanatos: ArrayBuffer, neutralFilters: any): SpectralData {
  const spaces: Record<string, ColorSpaceSpec> = {};
  for (const [name, s] of Object.entries<any>(tables.color_spaces)) {
    spaces[name] = {
      name, rgbToXYZ: s.matrix_RGB_to_XYZ, xyzToRGB: s.matrix_XYZ_to_RGB,
      whiteXY: s.whitepoint_xy, whiteXYZ: xyToXYZ(s.whitepoint_xy[0], s.whitepoint_xy[1]),
    };
  }
  return {
    wavelengths: tables.wavelengths, cmfs: tables.cmfs_cie1931_2deg, mallett: tables.mallett2019_basis,
    illuminants: tables.illuminants, spaces, hanatos: parseHanatos(hanatos), neutralFilters,
  };
}

let current: SpectralData | null = null;
export const setSpectralData = (d: SpectralData) => { current = d; };
export const spectral = (): SpectralData => {
  if (!current) throw new Error('Spectral data is not loaded');
  return current;
};
export const colorSpace = (name: string) => spectral().spaces[name] ?? spectral().spaces['sRGB'];

export function parseProfile(json: any): Profile {
  const i = json.info, d = json.data;
  return {
    info: {
      stock: i.stock, name: i.name, type: i.type, support: i.support, stage: i.stage, use: i.use, antihalation: i.antihalation,
      targetPrint: i.target_print ?? null, referenceIlluminant: i.reference_illuminant, viewingIlluminant: i.viewing_illuminant,
    },
    data: {
      wavelengths: d.wavelengths, logSensitivity: denull(d.log_sensitivity), channelDensity: denull(d.channel_density),
      baseDensity: denull(d.base_density), midscaleNeutralDensity: denull(d.midscale_neutral_density ?? []),
      logExposure: d.log_exposure, densityCurves: denull(d.density_curves), densityCurvesLayers: denull(d.density_curves_layers ?? []),
      raw: {
        window: denull(d.hanatos2025_adaptation_window_params ?? []),
        surface: denull(d.hanatos2025_adaptation_surface_params ?? []),
        model: denull2(d.density_curves_model),
      },
    },
  };
}
const denull2 = (m: any) => ({ centers: denull(m?.centers ?? []), amplitudes: denull(m?.amplitudes ?? []), sigmas: denull(m?.sigmas ?? []) });
