/**
 * WebGL2 film pipeline. One Job holds everything derived from a recipe for a given frame size; `run` renders either
 * the whole frame or a tile of it. Tiles read frame-wide statistics and wide blurs from a reduced global pass.
 */
import { type V3, IDENTITY, invert, map3, mulM, nanExtent, transpose, type M3 } from '../engine/math';
import { type Profile, colorSpace } from '../engine/data';
import { cam16Context, cam16Scale, cctfId, gamutWhite, outputCMax, rgbToRGB, xyzToRGB } from '../engine/color';
import type { DiffusionFilter, OutputSpace, Recipe } from '../engine/params';
import { couplerMatrix, curvesBeforeCouplers, morphedPrintCurves, normalizedCurves } from '../engine/curves';
import { type DensityMap, type TCLut, bandMap, blackWhiteCorrection, buildTCLut, makeExposer, midgrayDensity, paperBlurOnFilm, printExposureMap, viewingMap, viewingWhite } from '../engine/film';
import { balanceGain, bandWeights, nativePitchUM, opticalBlurUM, samplingAxis, scanLevels, scanSetup } from '../engine/scanner';
import { EXP_FIT, resolveDiffusion } from '../engine/diffusion';
import { BINOMIAL_RESIDUAL, DIR_GAMMA, grainPlan } from '../engine/grain';
import { meterEV } from '../engine/exposure';
import { whiteBalance } from '../engine/whitebalance';
import { spaceProfile } from '../codec/icc';
import type { GPU, Tex } from './gl';

const ONE: V3 = [1, 1, 1], ZERO: V3 = [0, 0, 0];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const maxOf = (a: V3) => Math.max(a[0], a[1], a[2]);
/** Blurs wider than this many output pixels are taken from the global pass when tiling. */
const LOCAL_SIGMA = 24;
interface Component { sigma: V3; weight: V3 }

/** Small memo so slider drags only rebuild the tables they touch. */
class Memo {
  private m = new Map<string, unknown>();
  get<T>(slot: string, deps: unknown[], make: () => T, drop?: (v: T) => void): T {
    const key = JSON.stringify(deps), hit = this.m.get(slot) as { key: string; v: T } | undefined;
    if (hit?.key === key) return hit.v;
    const v = make();
    if (hit) drop?.(hit.v);
    this.m.set(slot, { key, v });
    return v;
  }
  clear() { this.m.clear(); }
}

export interface Region { x: number; y: number; w: number; h: number }
interface Stats { ev: number; max: number; balance: V3; levels: { m: number; q: number } | null }
interface CacheEntry { tex: Tex; level: number }

export class Pipeline {
  private memo = new Memo();
  constructor(readonly gpu: GPU) {}
  dispose() { this.memo.clear(); this.gpu.trim(); }

  job(r: Recipe, film: Profile, print: Profile, width: number, height: number): Job {
    return new Job(this.gpu, this.memo, r, film, print, width, height);
  }
}

export class Job {
  private stats: Partial<Stats> = {};
  private wide = new Map<string, CacheEntry>();
  private proxy: { w: number; h: number } | null = null;
  /** Context pixels each tile needs around its core. Known after the global pass. */
  margin = 8;
  private tile: Region;
  private recording = false;
  private pixelUM: number;

  constructor(private gpu: GPU, private memo: Memo, readonly r: Recipe, private film: Profile, private print: Profile, readonly width: number, readonly height: number) {
    this.tile = { x: 0, y: 0, w: width, h: height };
    this.pixelUM = (r.camera.formatMM * 1000) / Math.max(width, height);
  }
  dispose() { for (const e of this.wide.values()) this.gpu.free(e.tex); this.wide.clear(); }

  /** Renders the reduced frame once and keeps what tiles need from it. */
  prepare(input: Tex) {
    if (this.r.bypass) return;
    this.recording = true;
    this.proxy = { w: input.w, h: input.h };
    this.tile = { x: 0, y: 0, w: input.w, h: input.h };
    this.gpu.free(this.film_(input, 'global'));
    this.recording = false;
  }
  /** Input: linear ProPhoto RGB of the region. Output: encoded RGB in the recipe's output space. */
  render(input: Tex, region?: Region, linear = false): Tex {
    this.tile = region ?? { x: 0, y: 0, w: this.width, h: this.height };
    return this.r.bypass ? this.plain(input, linear) : this.film_(input, linear ? 'linear' : 'encoded');
  }

  /* ---------- helpers ---------- */
  private get px() { return this.recording ? this.pixelUM * (this.width / this.proxy!.w) : this.pixelUM; }
  private get size() { return { w: this.tile.w, h: this.tile.h }; }
  private pass(name: Parameters<GPU['run']>[0], t: Record<string, Tex | null | undefined>, u: Parameters<GPU['run']>[3] = {}, consume: (Tex | null)[] = []): Tex {
    const o = this.gpu.run(name, this.size, t, u);
    this.gpu.free(...consume);
    return o;
  }
  private separable(src: Tex, sigma: V3, noise = false): Tex {
    const radius = Math.floor(3 * maxOf(sigma) + 0.5);
    const a = this.gpu.run('blur', src, { uA: src }, { uDir: [1, 0], uSigma: sigma, uRadius: radius, uNoise: noise });
    const b = this.gpu.run('blur', src, { uA: a }, { uDir: [0, 1], uSigma: sigma, uRadius: radius, uNoise: noise });
    this.gpu.free(a);
    return b;
  }
  /** base·src + Σ weight·G(σ)∗src. Consumes src. σ is given in µm. */
  private blurSum(key: string, src: Tex, comps: Component[], base: V3 = ZERO): Tex {
    const px = this.px, scale = this.recording ? this.width / this.proxy!.w : 1, tiled = !this.recording && this.proxy !== null;
    let keep: V3 = [...base], acc: Tex | null = null, reach = 0;
    const pyramid: Tex[] = [src];
    const add = (b: Tex, weight: V3, map: number[]) => {
      const next = this.pass('mixb', { uA: acc ?? src, uB: b }, { uWA: acc ? ONE : ZERO, uWB: weight, uMap: map }, [acc]);
      acc = next;
    };
    comps.forEach((c, i) => {
      if (maxOf(c.weight) <= 0) return;
      const s = mul(c.sigma, 1 / px), full = maxOf(s) * scale, id = `${key}#${i}`;
      const wide = full > LOCAL_SIGMA;
      if (tiled && wide) {
        const e = this.wide.get(id);
        if (!e) return;
        const f = 2 ** e.level, kx = this.proxy!.w / this.width / f, ky = this.proxy!.h / this.height / f;
        add(e.tex, c.weight, [kx, ky, this.tile.x * kx, this.tile.y * ky]);
        return;
      }
      if (!wide) reach = Math.max(reach, Math.ceil(3 * full) + (full > 4 ? 16 : 2));
      if (Math.floor(3 * maxOf(s) + 0.5) < 1) { keep = map3((k) => keep[k] + c.weight[k]); return; }
      const lo = Math.min(...s), cap = Math.max(0, Math.floor(Math.log2(Math.min(src.w, src.h) / 8)));
      const L = lo > 4 ? Math.min(Math.floor(Math.log2(lo / 3)), cap) : 0;
      while (pyramid.length <= L) {
        const p = pyramid[pyramid.length - 1];
        pyramid.push(this.gpu.run('half', { w: (p.w + 1) >> 1, h: (p.h + 1) >> 1 }, { uA: p }));
      }
      const f = 2 ** L;
      const b = this.separable(pyramid[L], L ? map3((k) => Math.sqrt(Math.max((s[k] / f) ** 2 - (1 - 4 ** -L) / 3, 0.25))) : s);
      add(b, c.weight, [1 / f, 1 / f, 0, 0]);
      if (this.recording && wide) this.wide.set(id, { tex: b, level: L }); else this.gpu.free(b);
    });
    if (this.recording) this.margin += reach;
    this.gpu.free(...pyramid.slice(1));
    if (!acc) {
      if (keep.every((v) => v === 1)) return src;
      return this.pass('mixb', { uA: src, uB: src }, { uWA: keep, uWB: ZERO, uMap: [1, 1, 0, 0] }, [src]);
    }
    if (maxOf(keep) > 0) acc = this.pass('mixb', { uA: acc, uB: src }, { uWA: ONE, uWB: keep, uMap: [1, 1, 0, 0] }, [acc]);
    this.gpu.free(src);
    return acc;
  }
  private gaussian(key: string, src: Tex, um: number): Tex { return um > 0 ? this.blurSum(key, src, [{ sigma: [um, um, um], weight: ONE }]) : src; }
  private diffuse(key: string, src: Tex, f: DiffusionFilter): Tex {
    const d = resolveDiffusion(f);
    if (!d) return src;
    const comps = d.items.flatMap(({ lambdaUM, weight }) => EXP_FIT.map(([a, k]) => ({ sigma: mul(ONE, lambdaUM * k), weight: mul(weight, a * d.scatter) })));
    return this.blurSum(key, src, comps, mul(ONE, 1 - d.scatter));
  }
  private curve(slot: string, rows: number[][], deps: unknown[]): Tex {
    return this.memo.get(slot, deps, () => this.gpu.upload(Float32Array.from(rows.flatMap((v) => [v[0], v[1], v[2], 1])), rows.length, 1, 4), (t) => this.gpu.free(t));
  }
  private table(slot: string, deps: unknown[], map: () => DensityMap, min: V3, max: V3) {
    const n = this.r.lutSteps;
    const uLut = this.memo.get(slot, [deps, n, min, max], () => this.gpu.upload3D(map().bake(n, min, max), n), (t) => this.gpu.free(t));
    return { uLut, uniforms: { uMin: min, uInvSpan: map3((c) => 1 / Math.max(max[c] - min[c], 1e-6)) } };
  }
  private shrink(tex: Tex, longEdge: number): { data: Float32Array; w: number; h: number } {
    const k = Math.min(1, longEdge / Math.max(tex.w, tex.h)), w = Math.max(1, Math.round(tex.w * k)), h = Math.max(1, Math.round(tex.h * k));
    const t = this.gpu.run('shrink', { w, h }, { uA: tex }, { uDst: [w, h] }), data = this.gpu.read(t);
    this.gpu.free(t);
    return { data, w, h };
  }
  private frameMax(tex: Tex): number {
    let t = tex;
    while (Math.max(t.w, t.h) > 8) { const n = this.gpu.run('maxr', { w: Math.ceil(t.w / 8), h: Math.ceil(t.h / 8) }, { uA: t }); if (t !== tex) this.gpu.free(t); t = n; }
    const d = this.gpu.read(t);
    if (t !== tex) this.gpu.free(t);
    let m = 0;
    for (let i = 0; i < d.length; i++) if (i % 4 < 3) m = Math.max(m, d[i]);
    return m;
  }

  /* ---------- stages ---------- */
  private adjust(input: Tex): Tex {
    const b = this.r.basic;
    return this.pass('adjust', { uA: input }, { uM: whiteBalance(b.temperature, b.tint, b.exposure), uColor: [b.saturation, b.vibrance] });
  }
  private plain(input: Tex, linear: boolean): Tex {
    const a = this.adjust(input);
    // Inverse of the import transform, so an unedited picture round-trips to the same values.
    return this.pass('finish', { uA: a }, { uM: invert(spaceProfile(this.r.output.space).toWorking), uAlgo: 0, uCCTF: linear ? 0 : cctfId(this.r.output.space) }, [a]);
  }
  private gamut(on = true): { u: Record<string, never>; cmax: Tex | null } {
    const { space, gamut: g, knee, lightness, lightnessKnee } = this.r.output;
    const id = on ? ['off', 'aces_rgc', 'oklch', 'oklrab', 'jzazbz', 'cam16ucs'].indexOf(g) : 0;
    if (id < 2) return { u: { uAlgo: id, uKnee: knee } as never, cmax: null };
    const cs = colorSpace(space), t = outputCMax(g, space), cam = cam16Context(cs.whiteXYZ);
    const cmax = this.memo.get('cmax', [g, space], () => {
      const d = new Float32Array(t.data.length * 4);
      t.data.forEach((v, i) => { d[i * 4] = v; });
      return this.gpu.upload(d, t.nH, t.nL, 4);
    }, (x) => this.gpu.free(x));
    return {
      cmax, u: {
        uAlgo: id, uKnee: knee, uLKnee: lightnessKnee, uLOn: lightness, uToXYZ: cs.rgbToXYZ, uFromXYZ: cs.xyzToRGB, uWhite: gamutWhite(g, space), uLRange: [t.lMin, t.lMax],
        uCamD: cam.d, uCamFL: cam.fL, uCamNBB: cam.nBB, uCamZ: cam.z, uCamAW: cam.aW, uCamScale: cam16Scale(cam), uCamFL025: cam.fL ** 0.25,
      } as never,
    };
  }

  private film_(input: Tex, mode: 'encoded' | 'linear' | 'global'): Tex {
    const { r, film, print, gpu } = this, H = r.halation, D = film.data, positive = film.info.type === 'positive';
    const measure = this.recording || !this.proxy;
    let img = this.adjust(input);
    if (r.camera.autoExposure) {
      if (measure) { const s = this.shrink(img, 256); this.stats.ev = meterEV(s.data, 4, s.w, s.h, r.camera.metering); }
    } else this.stats.ev = 0;

    /* exposure */
    const tcDeps = [film.info.stock, r.spectral, r.inputGamut, r.camera.uv, r.camera.ir];
    const lut = r.spectral.method === 'hanatos2025' ? this.memo.get<TCLut>('tc', tcDeps, () => buildTCLut(film, r)) : null;
    const tc = lut ? this.memo.get('tcTex', tcDeps, () => gpu.upload(lut.data, lut.size, lut.size, 3), (t) => gpu.free(t)) : null;
    const exposer = makeExposer(film, r, 'ProPhoto RGB', lut);
    const mid = this.memo.get('mid', [tcDeps, r.camera.ev, r.curve.gamma, r.enlarger.compensate], () => midgrayDensity(film, r, lut));
    const paperDeps = [film.info.stock, print.info.stock, tcDeps, r.camera.ev, r.curve.gamma, r.enlarger];
    const toPaper = r.scanFilm ? null : this.memo.get('toPaper', paperDeps, () => printExposureMap(film, print, r, mid));
    const bw = this.memo.get('bw', [paperDeps, r.scanFilm, r.scanner], () => blackWhiteCorrection(film, print, r, toPaper));
    img = this.pass('expose', { uA: img, uTC: tc }, { uM: exposer.matrix, uTable: !!lut, uGain: 2 ** (r.camera.ev + (this.stats.ev ?? 0)) }, [img]);
    img = this.diffuse('camdiff', img, r.camera.diffusion);
    img = this.gaussian('lens', img, r.camera.lensBlurUM);

    /* light spread in the emulsion */
    if (H.active) {
      if (H.boostEV > 0) {
        if (measure) this.stats.max = this.frameMax(img);
        const max = this.stats.max ?? 0;
        if (max > 0) {
          const x0 = Math.min(Math.max(0.184 * 2 ** H.protectEV, 0), max), a = 28 ** (1 - H.boostRange), u = 1 - x0 / max;
          const den = Math.exp(a * u) - a * u - 1;
          if (den > 1e-12) img = this.pass('boost', { uA: img }, { uP: [1 / max, a, x0, ((2 ** H.boostEV - 1) / den) * max] }, [img]);
        }
      }
      const s = Math.min(Math.max(H.scatterAmount, 0), 1);
      if (s > 0 && H.scatterScale > 0) {
        const core: Component = { sigma: mul(H.coreUM, H.scatterScale), weight: map3((c) => s * (1 - H.tailWeight[c])) };
        const tail = EXP_FIT.map(([a, k]): Component => ({ sigma: mul(H.tailUM, H.scatterScale * k), weight: map3((c) => s * a * H.tailWeight[c]) }));
        img = this.blurSum('scatter', img, [core, ...tail], mul(ONE, 1 - s));
      }
      const amount = mul(H.strength, H.amount);
      if (maxOf(amount) > 0 && H.scale > 0) {
        const n = Math.max(1, Math.round(H.bounces)), w = Array.from({ length: n }, (_, k) => H.decay ** k), t = w.reduce((a, b) => a + b);
        const norm = map3((c) => (H.renormalize ? 1 / (1 + amount[c]) : 1));
        img = this.blurSum('halation', img, w.map((v, k) => ({ sigma: mul(H.sigmaUM, H.scale * Math.sqrt(k + 1)), weight: map3((c) => (norm[c] * amount[c] * v) / t) })), norm);
      }
    }

    /* development */
    const curves = normalizedCurves(film), { max } = nanExtent(curves), M = couplerMatrix(r.couplers), x = D.logExposure;
    const uCurveX = [x[0], 1 / (x[x.length - 1] - x[0])], neg = { uCurveX, uGamma: r.curve.gamma };
    const first = this.curve('curve0', curves, [film.info.stock]);
    const log = this.pass('log', { uA: img }, { uScale: bw.filmGain }, [img]);
    let cmy = this.pass('develop', { uA: log, uCurve: first }, neg);
    if (r.couplers.active) {
      const second = this.curve('curve1', this.memo.get('before', [film.info.stock, r.couplers], () => curvesBeforeCouplers(curves, x, M, positive)), [film.info.stock, r.couplers]);
      let corr = this.pass('inhibit', { uA: cmy }, { uM: transpose(M), uMax: max, uPositive: positive }, [cmy]);
      const { sizeUM, tailUM, tailWeight: tw } = r.couplers;
      if (sizeUM > 0) corr = this.blurSum('dir', corr, [{ sigma: mul(ONE, sizeUM), weight: mul(ONE, 1 - tw) }, ...EXP_FIT.map(([a, k]): Component => ({ sigma: mul(ONE, tailUM * k), weight: mul(ONE, a * tw) }))]);
      cmy = this.pass('redevelop', { uA: log, uB: corr, uCurve: second }, neg, [corr]);
    }
    gpu.free(log);
    const plan = mode === 'global' ? null : this.memo.get('grain', [film.info.stock, r.grain, r.couplers, this.pixelUM], () => grainPlan(film, curves, r, this.pixelUM));
    if (plan) {
      let z = this.pass('noise', {}, { uOrigin: [this.tile.x, this.tile.y], uSalt: r.grain.seed, uSub: 200, uLogN: [0, 0] });
      const cloud = mul(plan.cloudUM, 1 / this.pixelUM);
      if (maxOf(cloud) > 0.35) { const b = this.separable(z, cloud, true); gpu.free(z); z = b; }
      const pad = (k: 'capLo' | 'capWidth' | 'variance' | 'c1' | 'c2') => Array.from({ length: 5 }, (_, i) => plan.layers[i]?.[k] ?? ZERO);
      cmy = this.pass('grain', { uA: cmy, uB: z }, { uLayers: plan.layers.length, uLo: pad('capLo'), uW: pad('capWidth'), uVar: pad('variance'), uC1: pad('c1'), uC2: pad('c2'), uDirGamma: DIR_GAMMA, uResidual: BINOMIAL_RESIDUAL }, [cmy, z]);
    }
    const floor: V3 = [-0.03, -0.03, -0.03], uCCTF = mode === 'linear' ? 0 : cctfId(r.output.space);
    const micro = (img: Tex) => this.sharpen(img, 'usm');

    /* scanning the film */
    if (r.scanFilm) {
      const setup = scanSetup(film, r, mid.mid), { weights, inv } = bandWeights(setup.spec);
      const lutT = this.table('scanLut', [film.info.stock, r.scanner.model], () => bandMap(film, weights, inv), floor, max);
      let t = this.pass('lut', { uA: cmy, uLut: lutT.uLut }, { ...lutT.uniforms, uScale: 1, uCurveOn: false }, [cmy]);
      t = this.gaussian('optics', t, opticalBlurUM(r));
      t = this.sensor(t, setup.spec.circular);
      if (measure) {
        const p = this.shrink(t, 256);
        this.stats.balance = balanceGain(p.data, 4, setup);
        this.stats.levels = scanLevels(r, setup, this.stats.balance);
      }
      const gain = this.stats.balance ?? ONE, lv = this.stats.levels ?? { m: 1, q: 0 };
      t = this.pass('invert', { uA: t }, {
        uBase: setup.base, uGain: gain, uColorGain: setup.colorGain, uUnmix: setup.spec.unmix, uInvGamma: setup.invGamma,
        uLevel: [lv.m, lv.q], uPositive: positive, uTone: [setup.tone.gamma, setup.tone.dMax, setup.tone.strength],
      }, [t]);
      if (r.scanner.nrOn && r.scanner.nrAmount > 0) {
        const b = this.gaussian('nr', this.copy(t), r.scanner.nrSigmaUM);
        t = this.pass('chroma', { uA: t, uB: b }, { uAmount: Math.min(r.scanner.nrAmount, 1) }, [t, b]);
      }
      t = this.sharpen(t, 'usmLuma');
      const g = this.gamut();
      return this.pass('finish', { uA: t, uCMax: g.cmax }, { ...g.u, uM: rgbToRGB('sRGB', r.output.space), uCCTF }, [t]);
    }

    /* printing */
    const E = r.enlarger, P = print.data, morphDeps = [print.info.stock, r.paper.morph, r.paper.gamma, r.paper.fast, r.paper.slow, r.paper.red, r.paper.green, r.paper.blue, r.paper.exhaustion];
    const paperRows = this.memo.get('paper', morphDeps, () => morphedPrintCurves(print, r.paper));
    const paper = this.curve('curveP', paperRows, morphDeps), pc = { uCurveX: [P.logExposure[0], 1 / (P.logExposure[P.logExposure.length - 1] - P.logExposure[0])], uGamma: 1 };
    const lutP = this.table('printLut', paperDeps, () => toPaper!, floor, max), scale = E.exposure * bw.printGain, blur = paperBlurOnFilm(r);
    let dens: Tex;
    if (blur > 0 || E.diffusion.active) {
      let e = this.pass('lut', { uA: cmy, uLut: lutP.uLut, uCurve: paper }, { ...lutP.uniforms, ...pc, uScale: scale, uCurveOn: false }, [cmy]);
      e = this.diffuse('enldiff', e, E.diffusion);
      e = this.gaussian('paper', e, blur);
      const l = this.pass('log', { uA: e }, { uScale: 1 }, [e]);
      dens = this.pass('develop', { uA: l, uCurve: paper }, pc, [l]);
    } else dens = this.pass('lut', { uA: cmy, uLut: lutP.uLut, uCurve: paper }, { ...lutP.uniforms, ...pc, uScale: scale, uCurveOn: true }, [cmy]);

    const white = viewingWhite(print), span = nanExtent(paperRows), lutV = this.table('viewLut', morphDeps, () => viewingMap(print), span.min, span.max);
    let glare: Tex | null = null;
    const G = r.paper;
    if (G.glare && G.glarePercent > 0 && mode !== 'global') {
      const s2 = Math.log(1 + G.glareRoughness ** 2);
      glare = this.pass('noise', {}, { uOrigin: [this.tile.x, this.tile.y], uSalt: r.grain.seed + 1337, uSub: 77, uLogN: [Math.log(G.glarePercent) - s2 / 2, Math.max(Math.sqrt(s2), 1e-6)] });
      if (G.glareBlur > 0) { const b = this.separable(glare, mul(ONE, G.glareBlur)); gpu.free(glare); glare = b; }
    }
    const late = r.scanner.lensBlurUM > 0 || (r.scanner.usmOn && r.scanner.usmAmount > 0), g = this.gamut();
    const m = xyzToRGB(r.output.space, white.xy) as M3;
    let out = this.pass('view', { uA: dens, uB: glare, uLut: lutV.uLut, uCMax: g.cmax }, {
      ...lutV.uniforms, ...g.u, uBWOn: bw.active, uBW: [bw.m, bw.q], uGlareOn: !!glare, uIllu: white.xyz, uM: m, uCCTF: late ? 0 : uCCTF,
    }, [dens, glare]);
    if (late) {
      out = micro(this.gaussian('scanlens', out, r.scanner.lensBlurUM));
      out = this.pass('finish', { uA: out }, { uM: IDENTITY, uAlgo: 0, uCCTF }, [out]);
    }
    return out;
  }
  private copy(t: Tex): Tex { return this.pass('mixb', { uA: t, uB: t }, { uWA: ONE, uWB: ZERO, uMap: [1, 1, 0, 0] }); }
  private sharpen(t: Tex, name: 'usm' | 'usmLuma'): Tex {
    const s = this.r.scanner;
    if (!s.usmOn || !(s.usmAmount > 0) || !(s.usmSigmaUM > 0)) return t;
    const b = this.gaussian('usm', this.copy(t), s.usmSigmaUM);
    return this.pass(name, { uA: t, uB: b }, { uAmount: s.usmAmount }, [t, b]);
  }
  private sensor(t: Tex, circular: boolean): Tex {
    const { r, gpu } = this, pitch = nativePitchUM(r.scanner.model, r.camera.formatMM), tiled = !this.recording && this.proxy;
    const W = tiled ? this.width : t.w, H = tiled ? this.height : t.h, um = this.px;
    if (this.recording) this.margin += Math.ceil((2 * pitch) / this.pixelUM) + 2;
    [W, H].forEach((n, axis) => {
      const s = this.memo.get(`axis${axis}${this.recording ? 'g' : ''}`, [n, pitch / um, circular], () => {
        const a = samplingAxis(n, pitch / um, circular);
        if (!a) return null;
        const pack = (len: number) => { const h = Math.ceil(len / 2048); return { w: 2048, h }; };
        const o = pack(a.offsets.length), k = pack(a.taps.length / 2), od = new Uint32Array(o.w * o.h), kd = new Float32Array(k.w * k.h * 2);
        od.set(a.offsets); kd.set(a.taps);
        return { off: gpu.upload(od, o.w, o.h, 1), taps: gpu.upload(kd, k.w, k.h, 2) };
      }, (v) => { if (v) gpu.free(v.off, v.taps); });
      if (s) t = this.pass('sample', { uA: t, uOff: s.off, uTaps: s.taps }, { uAxis: axis, uOrg: axis ? this.tile.y : this.tile.x }, [t]);
    });
    return t;
  }
}
/** Display conversion matrix for the preview canvas. */
export const displayMatrix = (from: OutputSpace, wide: boolean): M3 => mulM(IDENTITY, rgbToRGB(from, wide ? 'Display P3' : 'sRGB'));
