/** Serializable rendering recipe. Field meanings and defaults follow the SOLBE iOS app. */
import type { V3 } from './math';
import type { NeutralFilterDatabase, ProfileInfo } from './data';

export type V2 = [number, number];
export type ScannerModel = 'hs1800' | 'sp3000' | 'flextight_x5' | 'drum';
export type DiffusionFamily = 'black_pro_mist' | 'pro_mist' | 'glimmerglass' | 'cinebloom';
export type Aspect = 'original' | '1:1' | '6:7' | '3:4' | '2:3' | '16:9';
export type OutputSpace = 'sRGB' | 'Display P3' | 'ProPhoto RGB' | 'ITU-R BT.2020' | 'ACEScg';
export type Metering = 'center_weighted' | 'average' | 'median' | 'partial' | 'matrix' | 'multi_zone' | 'highlight_weighted';

export interface DiffusionFilter {
  active: boolean; family: DiffusionFamily; strength: number; scale: number; warmth: number;
  coreIntensity: number; coreSize: number; haloIntensity: number; haloSize: number; bloomIntensity: number; bloomSize: number;
}

export interface LensSettings {
  on: boolean; model: 'hc50ii' | 'hc80' | 'hc150'; aperture: number;
  /** Focus point in the upright, uncropped picture (0–1); −1 lets the app choose. */
  focusX: number; focusY: number;
  /** Depth strength: disparity of the nearest object in 1/m. */
  amount: number; lights: number; vignette: number;
}

export interface Recipe {
  version: 1;
  film: string;
  print: string;
  /** Skips the whole film simulation; only basic adjustments are applied. */
  bypass: boolean;
  scanFilm: boolean;
  basic: { exposure: number; temperature: number; tint: number; saturation: number; vibrance: number };
  frame: { aspect: Aspect; rotate: 0 | 90 | 180 | 270; flip: boolean };
  lens: LensSettings;
  camera: {
    ev: number; autoExposure: boolean; metering: Metering; lensBlurUM: number; formatMM: number;
    uv: V3; ir: V3; diffusion: DiffusionFilter;
  };
  spectral: { method: 'hanatos2025' | 'mallett2019'; window: boolean; surface: boolean; blur: number };
  inputGamut: { active: boolean; algorithm: 'xy' | 'oklch'; knee: V3 };
  curve: { gamma: number };
  grain: { active: boolean; sublayers: boolean; particleArea: number; seed: number };
  halation: {
    active: boolean; scatterAmount: number; scatterScale: number; amount: number; scale: number;
    coreUM: V3; tailUM: V3; tailWeight: V3; boostEV: number; boostRange: number; protectEV: number;
    strength: V3; sigmaUM: V3; bounces: number; decay: number; renormalize: boolean;
  };
  couplers: {
    active: boolean; amount: number; same: number; inter: number;
    gammaSame: V3; gammaR: V2; gammaG: V2; gammaB: V2; sizeUM: number; tailUM: number; tailWeight: number;
  };
  enlarger: {
    illuminant: string; exposure: number; compensate: boolean; normalize: boolean;
    shiftY: number; shiftM: number; databaseFilters: boolean; neutralC: number; neutralM: number; neutralY: number;
    lensBlurUM: number; paperBlurUM: number; printLongEdgeMM: number; diffusion: DiffusionFilter;
    preflash: number; preflashY: number; preflashM: number;
  };
  paper: {
    morph: boolean; gamma: number; fast: number; slow: number; red: number; green: number; blue: number; exhaustion: number;
    glare: boolean; glarePercent: number; glareRoughness: number; glareBlur: number;
  };
  scanner: {
    model: ScannerModel; lensBlurUM: number; whiteOn: boolean; blackOn: boolean; white: number; black: number;
    contrast: number; nrOn: boolean; nrAmount: number; nrSigmaUM: number; usmOn: boolean; usmSigmaUM: number; usmAmount: number;
  };
  output: { space: OutputSpace; gamut: 'off' | 'aces_rgc' | 'oklch' | 'oklrab' | 'jzazbz' | 'cam16ucs'; knee: V3; lightness: boolean; lightnessKnee: V3 };
  lutSteps: number;
}

const diffusion = (): DiffusionFilter => ({
  active: false, family: 'glimmerglass', strength: 0.5, scale: 1, warmth: 0,
  coreIntensity: 1, coreSize: 1, haloIntensity: 1, haloSize: 1, bloomIntensity: 1, bloomSize: 1,
});

/** Undigested defaults (matches RuntimePhotoParams()). */
export const baseRecipe = (film = 'kodak_portra_400', print = 'kodak_portra_endura'): Recipe => ({
  version: 1, film, print, bypass: false, scanFilm: false,
  basic: { exposure: 0, temperature: 5500, tint: 0, saturation: 1, vibrance: 0 },
  frame: { aspect: 'original', rotate: 0, flip: false },
  lens: { on: false, model: 'hc80', aperture: 1.8, focusX: -1, focusY: -1, amount: 2, lights: 0.5, vignette: 0.5 },
  camera: {
    ev: 0, autoExposure: false, metering: 'center_weighted', lensBlurUM: 0, formatMM: 35,
    uv: [0, 410, 8], ir: [0, 675, 15], diffusion: diffusion(),
  },
  spectral: { method: 'hanatos2025', window: true, surface: true, blur: 0 },
  inputGamut: { active: true, algorithm: 'xy', knee: [0, 1, 6] },
  curve: { gamma: 1 },
  grain: { active: true, sublayers: true, particleArea: 0.2, seed: 42 },
  halation: {
    active: true, scatterAmount: 1, scatterScale: 1, amount: 1, scale: 1,
    coreUM: [2.2, 2, 1.6], tailUM: [9.3, 9.7, 9.1], tailWeight: [0.78, 0.65, 0.67],
    boostEV: 0, boostRange: 0.3, protectEV: 4, strength: [0.05, 0.015, 0], sigmaUM: [65, 65, 65],
    bounces: 3, decay: 0.5, renormalize: true,
  },
  couplers: {
    active: true, amount: 1, same: 1, inter: 1, gammaSame: [0.341, 0.324, 0.273],
    gammaR: [0.355, 0.305], gammaG: [0.154, 0.358], gammaB: [0.171, 0.225], sizeUM: 20, tailUM: 200, tailWeight: 0.06,
  },
  enlarger: {
    illuminant: 'TH-KG3', exposure: 1, compensate: true, normalize: true, shiftY: 0, shiftM: 0, databaseFilters: true,
    neutralC: 0, neutralM: 65, neutralY: 55, lensBlurUM: 3.2, paperBlurUM: 2.2, printLongEdgeMM: 152.4,
    diffusion: diffusion(), preflash: 0, preflashY: 0, preflashM: 0,
  },
  paper: {
    morph: false, gamma: 1, fast: 1, slow: 1, red: 1, green: 1, blue: 1, exhaustion: 0,
    glare: true, glarePercent: 0.03, glareRoughness: 0.7, glareBlur: 0.5,
  },
  scanner: {
    model: 'hs1800', lensBlurUM: 0, whiteOn: false, blackOn: false, white: 0.98, black: 0.01, contrast: 1,
    nrOn: false, nrAmount: 0, nrSigmaUM: 12, usmOn: false, usmSigmaUM: 4, usmAmount: 0,
  },
  output: { space: 'sRGB', gamut: 'oklch', knee: [0, 1, 6], lightness: true, lightnessKnee: [0.7, 1, 2.2] },
  lutSteps: 33,
});

const HALATION: Record<string, { sigma: number; strength: V3 }> = {
  'still|strong': { sigma: 65, strength: [0.015, 0.005, 0] },
  'still|weak': { sigma: 65, strength: [0.08, 0.02, 0] },
  'still|no': { sigma: 65, strength: [0.3, 0.1, 0.015] },
  'cine|strong': { sigma: 50, strength: [0.015, 0.005, 0] },
  'cine|weak': { sigma: 50, strength: [0.08, 0.02, 0] },
  'cine|no': { sigma: 50, strength: [0.3, 0.1, 0.015] },
};

/** Stock-specific couplers, halation and neutral filters. Mutates and returns the recipe. */
export function applyStockSpecifics(r: Recipe, film: ProfileInfo, filters: NeutralFilterDatabase): Recipe {
  applyNeutralFilters(r, filters);
  const c = r.couplers;
  const set = (same: V3, a: V2, b: V2, d: V2) => { c.gammaSame = same; c.gammaR = a; c.gammaG = b; c.gammaB = d; };
  if (film.type === 'positive') set([0.12, 0.08, 0.06], [0.12, 0.06], [0.08, 0.06], [0.06, 0.06]);
  else set([0.336, 0.319, 0.273], [0.353, 0.302], [0.154, 0.353], [0.168, 0.226]);
  if (film.stock === 'fujifilm_velvia_100') set([0.108, 0.072, 0.054], [0.108, 0.054], [0.072, 0.054], [0.054, 0.054]);
  if (film.stock === 'fujifilm_provia_100f') set([0.156, 0.104, 0.078], [0.156, 0.078], [0.104, 0.078], [0.078, 0.078]);
  const h = HALATION[`${film.use}|${film.antihalation}`];
  if (h) { r.halation.sigmaUM = [h.sigma, h.sigma, h.sigma]; r.halation.strength = [...h.strength]; }
  return r;
}

export function applyNeutralFilters(r: Recipe, filters: NeutralFilterDatabase): Recipe {
  const n = r.enlarger.databaseFilters ? filters[r.print]?.[r.enlarger.illuminant]?.[r.film] : undefined;
  if (n) [r.enlarger.neutralC, r.enlarger.neutralM, r.enlarger.neutralY] = n;
  return r;
}

const ASPECTS: Record<Exclude<Aspect, 'original'>, number> = { '1:1': 1, '6:7': 6 / 7, '3:4': 3 / 4, '2:3': 2 / 3, '16:9': 9 / 16 };

/** Centered crop of a film aspect ratio, in the orientation of the picture. */
export function cropRect(aspect: Aspect, w: number, h: number): { x: number; y: number; w: number; h: number } {
  if (aspect === 'original' || w <= 0 || h <= 0) return { x: 0, y: 0, w, h };
  const s = Math.min(w, h), l = Math.max(w, h), k = ASPECTS[aspect];
  const cs = Math.min(s, Math.max(1, Math.round(l * k))), cl = Math.min(l, Math.round(s / k));
  const cw = w >= h ? cl : cs, ch = w >= h ? cs : cl;
  return { x: (w - cw) >> 1, y: (h - ch) >> 1, w: cw, h: ch };
}

/** Test/reference mode: removes every spatial and random effect. */
export function withoutSpatialAndRandom(r: Recipe): Recipe {
  const o = structuredClone(r);
  o.halation.coreUM = [0, 0, 0]; o.halation.tailUM = [0, 0, 0]; o.halation.sigmaUM = [0, 0, 0];
  o.couplers.sizeUM = 0; o.camera.lensBlurUM = 0; o.enlarger.lensBlurUM = 0; o.enlarger.paperBlurUM = 0;
  o.enlarger.diffusion.active = false; o.camera.diffusion.active = false; o.scanner.lensBlurUM = 0;
  o.scanner.nrOn = false; o.scanner.usmOn = false; o.scanner.usmAmount = 0; o.paper.glareBlur = 0;
  o.grain.active = false; o.paper.glare = false;
  return o;
}
