/** Owns the GPU, the profiles and the current picture. Runs inside the render worker (or directly in tests). */
import { type Profile, buildSpectralData, parseProfile, setSpectralData } from '../engine/data';
import { cctfId } from '../engine/color';
import { type OutputSpace, type Recipe, baseRecipe } from '../engine/params';
import { GPU, type Tex } from './gl';
import { type Region, type Job, Pipeline, displayMatrix } from './pipeline';
import { type DepthMap, LensBlur, type LensData } from './lens';
import { type Geometry, type SourceImage, coveredRect, geometry, reduce } from './source';

const TILE = 1024, SINGLE = 2048;
export type SampleFormat = 'u8' | 'u16' | 'f32';
export interface Rendered { width: number; height: number; data: Uint8ClampedArray | Uint16Array | Float32Array }

export class Engine {
  /** Long edge of the reduced global pass used by tiled renders. */
  proxy = 1536;
  gpu: GPU;
  private pipe: Pipeline;
  /** Thumbnails switch stocks constantly, so they get their own table cache. */
  private thumbs: Pipeline;
  private profiles = new Map<string, Profile>();
  private source: SourceImage | null = null;
  private reduced = new Map<number, { src: SourceImage; tex: Tex; trc: null }>();
  private trc: { curve: Float32Array; tex: Tex } | null = null;
  /** Prepared full-resolution job, reused while the user pans at 1:1. */
  private detail: { key: string; job: Job } | null = null;

  private lens!: LensBlur;
  /** Blurred preview input, kept while only film settings change. */
  private blurred: { key: string; tex: Tex } | null = null;
  /** 35 mm equivalent focal length the photo was taken with, 0 if unknown. */
  focal35 = 0;

  constructor(private base: string) {
    this.gpu = new GPU(new OffscreenCanvas(16, 16));
    this.pipe = new Pipeline(this.gpu);
    this.thumbs = new Pipeline(this.gpu);
  }
  get wideGamut() { return this.gpu.wideGamut; }
  private url = (p: string) => new URL(`engine/${p}`, this.base).href;
  private async json(p: string) {
    const r = await fetch(this.url(p));
    if (!r.ok) throw new Error(`fetch ${p}: ${r.status}`);
    return r.json();
  }
  async load() {
    const [tables, filters, spectra] = await Promise.all([
      this.json('spectral_tables.json'), this.json('neutral_print_filters.json'), fetch(this.url('hanatos2025_spectra.bin')).then((r) => r.arrayBuffer()),
    ]);
    setSpectralData(buildSpectralData(tables, spectra, filters));
    const lenses: LensData[] = await this.json('lenses/lenses.json');
    const spots = await Promise.all(lenses.map((l) => fetch(this.url(`lenses/${l.id}.bin`)).then((r) => r.arrayBuffer())));
    this.lens = new LensBlur(this.gpu, new Map(lenses.map((l, i) => [l.id, { ...l, spots: new Uint8Array(spots[i]) }])));
  }
  async profile(stock: string): Promise<Profile> {
    let p = this.profiles.get(stock);
    if (!p) { p = parseProfile(await this.json(`profiles/${stock}.json`)); this.profiles.set(stock, p); }
    return p;
  }

  setSource(src: SourceImage | null) {
    this.dropDetail();
    for (const r of this.reduced.values()) this.gpu.free(r.tex);
    this.reduced.clear();
    if (this.trc) { this.gpu.free(this.trc.tex); this.trc = null; }
    this.pipe.dispose();
    this.source = src;
    this.setDepth(null);
  }
  setDepth(map: DepthMap | null) { this.dropDetail(); this.dropBlurred(); this.lens.setDepth(map); }
  private dropBlurred() { if (this.blurred) this.gpu.free(this.blurred.tex); this.blurred = null; }
  /** Upright picture for the depth model: linear ProPhoto RGB plus its size. */
  upright(width: number, height: number): Float32Array {
    const s = this.need(), long = Math.max(width, height), { src, tex } = this.scaled(Math.min(1536, Math.max(s.width, s.height)));
    const g = geometry(src.width, src.height, src.orientation, { aspect: 'original', rotate: 0, flip: false }), whole = this.ingest(src, g, { x: 0, y: 0, w: g.width, h: g.height }, tex);
    const small = long <= Math.max(g.width, g.height) ? this.gpu.run('shrink', { w: width, h: height }, { uA: whole }, { uDst: [width, height] }) : this.gpu.run('mixb', { w: width, h: height }, { uA: whole, uB: whole }, { uWA: [0, 0, 0], uWB: [1, 1, 1], uMap: [g.width / width, g.height / height, 0, 0] });
    const d = this.gpu.read(small), out = new Float32Array(width * height * 3);
    for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = d[i * 4 + c];
    this.gpu.free(whole, small);
    return out;
  }
  /** Loads a region and, when the recipe asks for it, runs it through the simulated lens first. */
  private input(r: Recipe, s: SourceImage, g: Geometry, region: Region, whole?: Tex, show = false): Tex {
    if (!show && !this.lens.active(r)) return this.ingest(s, g, region, whole);
    const [w, h] = s.orientation >= 5 ? [s.height, s.width] : [s.width, s.height];
    return this.lens.render(r, w, h, this.focal35, region, (q) => this.ingest(s, g, q, whole), show);
  }
  private dropDetail() { this.detail?.job.dispose(); this.detail = null; }
  private need(): SourceImage { if (!this.source) throw new Error('no-image'); return this.source; }

  private scaled(longEdge: number): { src: SourceImage; tex: Tex } {
    const hit = this.reduced.get(longEdge);
    if (hit) return hit;
    const bigger = [...this.reduced.entries()].filter(([k]) => k >= longEdge * 2).sort((a, b) => a[0] - b[0])[0];
    const src = reduce(bigger ? bigger[1].src : this.need(), longEdge);
    const e = { src, tex: this.uploadWhole(src), trc: null };
    this.reduced.set(longEdge, e);
    return e;
  }
  private uploadWhole(s: SourceImage) { return this.gpu.upload(s.data, s.width, s.height, s.channels); }
  private curveTex(s: SourceImage): Tex | null {
    if (!s.curve) return null;
    if (this.trc?.curve === s.curve) return this.trc.tex;
    if (this.trc) this.gpu.free(this.trc.tex);
    const n = s.curve.length / 3;
    this.trc = { curve: s.curve, tex: this.gpu.upload(s.curve, 256, n / 256, 3) };
    return this.trc.tex;
  }
  /** Loads a frame region of a source into a linear working texture. */
  private ingest(s: SourceImage, g: Geometry, region: Region, whole?: Tex): Tex {
    const rect = coveredRect(g.map, region.x, region.y, region.w, region.h);
    const tex = whole ?? this.gpu.upload(s.data, rect.w, rect.h, s.channels, { length: s.width, x: rect.x, y: rect.y });
    const m = g.map, ox = m[0] * region.x + m[1] * region.y + m[4] - (whole ? 0 : rect.x), oy = m[2] * region.x + m[3] * region.y + m[5] - (whole ? 0 : rect.y);
    const int = !(s.data instanceof Float32Array);
    const out = this.gpu.run('ingest', region, { uInt: int ? tex : null, uFlt: int ? null : tex, uTRC: this.curveTex(s) }, { uIsInt: int, uHasTRC: !!s.curve, uRot: m.slice(0, 4), uOff: [ox, oy], uM: s.toWorking });
    if (!whole) this.gpu.free(tex);
    return out;
  }
  private async makeJob(r: Recipe, w: number, h: number, pipe = this.pipe) {
    return pipe.job(r, await this.profile(r.film), await this.profile(r.print), w, h);
  }
  frameSize(r: Recipe) { const s = this.need(), g = geometry(s.width, s.height, s.orientation, r.frame); return { width: g.width, height: g.height }; }

  private present(tex: Tex, space: OutputSpace): ImageBitmap {
    const c = this.gpu.canvas;
    if (c.width !== tex.w || c.height !== tex.h) { c.width = tex.w; c.height = tex.h; }
    this.gpu.run('present', null, { uA: tex }, { uM: displayMatrix(space, this.wideGamut), uIn: cctfId(space), uPass: false });
    return c.transferToImageBitmap();
  }
  /** Whole-frame preview at a reduced size. */
  async preview(r: Recipe, longEdge: number, thumb = false, depth = false): Promise<{ bitmap: ImageBitmap; bins: Uint32Array }> {
    const { src, tex } = this.scaled(longEdge), g = geometry(src.width, src.height, src.orientation, r.frame);
    const all = { x: 0, y: 0, w: g.width, h: g.height }, own = src === this.source ? undefined : tex;
    if (depth && this.lens.map) {
      const t = this.input(r, src, g, all, own, true), bitmap = this.present(t, 'sRGB');
      this.gpu.free(t);
      return { bitmap, bins: new Uint32Array(768) };
    }
    const job = await this.makeJob(r, g.width, g.height, thumb ? this.thumbs : this.pipe);
    const lens = !thumb && this.lens.active(r);
    let input: Tex;
    if (lens) {
      const key = JSON.stringify([longEdge, r.lens, r.frame, this.focal35]);
      if (this.blurred?.key !== key) { this.dropBlurred(); this.blurred = { key, tex: this.input(r, src, g, all, own) }; }
      input = this.blurred.tex;
    } else input = this.ingest(src, g, all, own);
    const out = job.render(input);
    const bins = thumb ? new Uint32Array(0) : this.histogram(out), bitmap = this.present(out, r.output.space);
    this.gpu.free(lens ? null : input, out === input ? null : out); job.dispose();
    return { bitmap, bins };
  }
  private histogram(tex: Tex): Uint32Array {
    const k = Math.min(1, 256 / Math.max(tex.w, tex.h)), w = Math.max(1, Math.round(tex.w * k)), h = Math.max(1, Math.round(tex.h * k));
    const t = this.gpu.run('shrink', { w, h }, { uA: tex }, { uDst: [w, h] }), d = this.gpu.read(t), bins = new Uint32Array(768);
    this.gpu.free(t);
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) bins[c * 256 + Math.min(255, Math.max(0, Math.round(d[i + c] * 255)))]++;
    return bins;
  }

  private async global(job: Job, r: Recipe) {
    if (r.bypass) return;
    const p = this.scaled(this.proxy), g = geometry(p.src.width, p.src.height, p.src.orientation, r.frame);
    const input = this.input(r, p.src, g, { x: 0, y: 0, w: g.width, h: g.height }, p.tex);
    job.prepare(input);
    this.gpu.free(input);
  }
  /** One output rectangle at full resolution, including its context margin. Returned texture is `outer`-sized. */
  private tile(job: Job, s: SourceImage, g: Geometry, core: Region, linear: boolean): { tex: Tex; dx: number; dy: number } {
    // Origins stay on a coarse grid so that pyramid levels line up between neighbours.
    const m = job.r.bypass ? 0 : job.margin, x = Math.max(0, Math.floor((core.x - m) / 16) * 16), y = Math.max(0, Math.floor((core.y - m) / 16) * 16);
    const outer = { x, y, w: Math.min(g.width, core.x + core.w + m) - x, h: Math.min(g.height, core.y + core.h + m) - y };
    const input = this.input(job.r, s, g, outer), tex = job.render(input, outer, linear);
    this.gpu.free(input);
    return { tex, dx: core.x - x, dy: core.y - y };
  }
  /** Full-resolution pixels for the visible part of the frame. */
  async region(r: Recipe, rect: Region): Promise<ImageBitmap> {
    const s = this.need(), g = geometry(s.width, s.height, s.orientation, r.frame), key = JSON.stringify(r);
    if (this.detail?.key !== key) {
      this.dropDetail();
      const job = await this.makeJob(r, g.width, g.height);
      if (Math.max(g.width, g.height) > this.proxy) await this.global(job, r);
      this.detail = { key, job };
    }
    const { tex, dx, dy } = this.tile(this.detail.job, s, g, rect, false);
    const cut = this.gpu.run('mixb', rect, { uA: tex, uB: tex }, { uWA: [0, 0, 0], uWB: [1, 1, 1], uMap: [1, 1, dx, dy] });
    const b = this.present(cut, r.output.space);
    this.gpu.free(tex, cut);
    return b;
  }
  /** Full export render. `linear` skips the transfer function (OpenEXR, float TIFF). */
  async render(r: Recipe, o: { longEdge?: number; format: SampleFormat; linear?: boolean; onProgress?: (f: number) => void; cancelled?: () => boolean; tile?: number }): Promise<Rendered> {
    this.dropDetail();
    let s = this.need();
    if (o.longEdge && o.longEdge < Math.max(s.width, s.height)) s = reduce(s, o.longEdge);
    const g = geometry(s.width, s.height, s.orientation, r.frame), { width: W, height: H } = g, n = W * H * 3;
    const data = o.format === 'u8' ? new Uint8ClampedArray(n) : o.format === 'u16' ? new Uint16Array(n) : new Float32Array(n);
    const job = await this.makeJob(r, W, H), single = Math.max(W, H) <= SINGLE && !o.tile, step = single ? SINGLE : (o.tile ?? TILE);
    try {
      if (!single) await this.global(job, r);
      const cols = Math.ceil(W / step), rows = Math.ceil(H / step), buf = new Float32Array(Math.min(step, W) * Math.min(step, H) * 4);
      for (let j = 0, done = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const core = { x: i * step, y: j * step, w: Math.min(step, W - i * step), h: Math.min(step, H - j * step) };
        const t = this.tile(job, s, g, core, !!o.linear);
        this.gpu.read(t.tex, t.dx, t.dy, core.w, core.h, buf);
        this.gpu.free(t.tex);
        store(buf, data, core, W, o.format);
        o.onProgress?.(++done / (cols * rows));
        await new Promise((f) => setTimeout(f));
        if (o.cancelled?.()) throw new Error('cancelled');
      }
    } finally { job.dispose(); this.gpu.trim(); }
    return { width: W, height: H, data };
  }
  static defaults = baseRecipe;
}

function store(buf: Float32Array, out: Rendered['data'], c: Region, W: number, f: SampleFormat) {
  const k = f === 'u8' ? 255 : 65535;
  for (let y = 0, p = 0; y < c.h; y++) {
    let d = ((c.y + y) * W + c.x) * 3;
    for (let x = 0; x < c.w; x++, p += 4, d += 3) {
      if (f === 'f32') { out[d] = buf[p]; out[d + 1] = buf[p + 1]; out[d + 2] = buf[p + 2]; }
      else for (let q = 0; q < 3; q++) { const v = buf[p + q]; out[d + q] = v > 0 ? (v < 1 ? v * k + 0.5 : k) | 0 : 0; }
    }
  }
}
