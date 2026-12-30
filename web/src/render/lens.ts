/** Lens blur: turns a picture and its depth map into what one of the traced lenses would have recorded. */
import type { LensSettings, Recipe } from '../engine/params';
import type { GPU, Tex } from './gl';
import type { Region } from './pipeline';
import { type Affine, geometry } from './source';

export interface LensData {
  id: string; name: string; patent: string; focal: number; minFocus: number; kernel: number; fNumbers: number[]; defocusMM: number[]; fields: number[];
  extentMM: number[][][]; fluxFields: number[]; flux: number[][]; spots: Uint8Array;
}
/** Relative disparity (1 = nearest) in upright picture space, with the picture at the same size as edge guide (linear ProPhoto RGB). */
export interface DepthMap { width: number; height: number; disparity: Float32Array; guide: Float32Array }

const DIAGONAL_MM = 43.266, DEAD_MM = 0.012, MAX_MM = 3, FIRST_PX = 0.75, RATIO = 1.5, EPS = 1e-4;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const bracket = (axis: number[], v: number): [number, number, number] => {
  const n = axis.length - 1;
  if (v <= axis[0]) return [0, 0, 0];
  if (v >= axis[n]) return [n, n, 0];
  const i = axis.findIndex((x) => x > v) - 1;
  return [i, i + 1, (v - axis[i]) / (axis[i + 1] - axis[i])];
};

/** Defocus to look up in the traced data. Below the smallest traced value the spot keeps its shape and only shrinks. */
const traced = (axis: number[], mm: number) => { const least = Math.min(...axis.map(Math.abs)); return Math.min(axis.at(-1)!, Math.max(axis[0], mm < 0 ? Math.min(mm, -least) : Math.max(mm, least))); };

/** Disparity the lens focuses on: the chosen point, or a guess at the main subject. */
export function focusDisparity(d: DepthMap, l: LensSettings): number {
  const { width: w, height: h, disparity: v } = d;
  if (l.focusX >= 0 && l.focusY >= 0) {
    const cx = Math.round(l.focusX * (w - 1)), cy = Math.round(l.focusY * (h - 1)), a: number[] = [];
    for (let y = -2; y <= 2; y += 2) for (let x = -2; x <= 2; x += 2) a.push(v[Math.min(h - 1, Math.max(0, cy + y)) * w + Math.min(w - 1, Math.max(0, cx + x))]);
    return a.sort((p, q) => p - q)[4];
  }
  // Centre-weighted 75th percentile: the nearer of the things in the middle, but not the ground at the lower edge.
  const bins = new Float64Array(256);
  let sum = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const k = Math.exp(-(((x / w - 0.5) / 0.2) ** 2) - ((y / h - 0.5) / 0.22) ** 2);
    bins[Math.min(255, Math.max(0, Math.round(v[y * w + x] * 255)))] += k; sum += k;
  }
  for (let i = 0, a = 0; i < 256; i++) { a += bins[i]; if (a >= sum * 0.75) return i / 255; }
  return 1;
}

interface Layer { c: number; lo: number; hi: number; own: [number, number]; next: [number, number]; behind: boolean; step: number; radius: number; reach: number }

export class LensBlur {
  private depth: { map: DepthMap; tex: Tex } | null = null;
  private spots = new Map<string, Tex>();
  constructor(private gpu: GPU, private lenses: Map<string, LensData>) {}
  setDepth(map: DepthMap | null) {
    if (this.depth) this.gpu.free(this.depth.tex);
    this.depth = null;
    if (!map) return;
    const n = map.width * map.height, d = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { d[i * 4] = map.guide[i * 3]; d[i * 4 + 1] = map.guide[i * 3 + 1]; d[i * 4 + 2] = map.guide[i * 3 + 2]; d[i * 4 + 3] = map.disparity[i]; }
    this.depth = { map, tex: this.gpu.upload(d, map.width, map.height, 4) };
  }
  get map() { return this.depth?.map ?? null; }
  active(r: Recipe) { return r.lens.on && !!this.depth && this.lenses.has(r.lens.model); }

  /**
   * `load` fetches linear pixels of a frame rectangle. `width`/`height` describe the upright picture at this resolution.
   * Returns exactly the `outer` rectangle.
   */
  render(r: Recipe, width: number, height: number, focal35: number, outer: Region, load: (r: Region) => Tex, show = false): Tex {
    const gpu = this.gpu, l = r.lens, lens = this.lenses.get(l.model)!, { map, tex } = this.depth!, frame = geometry(width, height, 1, r.frame), m = frame.map;
    const pxPerMM = Math.hypot(width, height) / DIAGONAL_MM, N = Math.max(l.aperture, lens.fNumbers[0]);
    // Swapping a 28 mm view for an 80 mm lens means standing further back, so distances grow with the focal length (as on iOS).
    const taken = Math.min(200, Math.max(13, focal35 || 28)), stand = Math.min(6, Math.max(0.25, lens.focal / taken));
    const gain = ((lens.focal ** 2 / (2 * N) / stand) * l.amount * pxPerMM) / 1000, focus = focusDisparity(map, l), dead = Math.max(DEAD_MM * pxPerMM, 0.3), max = MAX_MM * pxPerMM;
    const common = { uCoC: [gain, focus, dead], uMaxCoC: show ? Math.max(gain * 0.7, 1) : max };
    const kx = map.width / width, ky = map.height / height, pull = (reg: Region) => {
      const src = load(reg), ox = m[0] * reg.x + m[1] * reg.y + m[4], oy = m[2] * reg.x + m[3] * reg.y + m[5];
      const out = gpu.run('lensDepth', reg, { uA: src, uDepth: tex }, { ...common, uRotF: [m[0] * kx, m[1] * kx, m[2] * ky, m[3] * ky], uOffF: [(ox + 0.5) * kx - 0.5, (oy + 0.5) * ky - 0.5], uShow: show });
      gpu.free(src);
      return out;
    };
    if (show) return pull(outer);

    const [f0, f1, ft] = bracket(lens.fNumbers, N);
    const extent = (c: number) => { // largest spot half-width in px for a CoC in px
      const mm = c / pxPerMM, ax = lens.defocusMM, q = traced(ax, mm), [a, b, t] = bracket(ax, q);
      const e = Math.max(...lens.fields.map((_, h) => lerp(lerp(lens.extentMM[f0][a][h], lens.extentMM[f1][a][h], ft), lerp(lens.extentMM[f0][b][h], lens.extentMM[f1][b][h], ft), t)));
      return Math.max((e / Math.abs(q)) * Math.abs(c), 0.5);
    };
    const whole = this.range(m, frame, { x: 0, y: 0, w: frame.width, h: frame.height }, kx, ky), cocOf = (d: number) => Math.sign(focus - d) * Math.min(Math.abs(focus - d) * gain, max);
    const reachPx = Math.ceil(Math.max(extent(cocOf(whole[0])), extent(cocOf(whole[1]))) * 1.05) + 34;
    const GRID = 64, x0 = Math.max(0, Math.floor((outer.x - reachPx) / GRID) * GRID), y0 = Math.max(0, Math.floor((outer.y - reachPx) / GRID) * GRID);
    const reg: Region = { x: x0, y: y0, w: Math.min(frame.width, outer.x + outer.w + reachPx + GRID) - x0, h: Math.min(frame.height, outer.y + outer.h + reachPx + GRID) - y0 };
    const near = this.range(m, frame, reg, kx, ky), lo = cocOf(near[1]), hi = cocOf(near[0]);
    const layers = makeLayers(Math.max(-lo, hi, FIRST_PX * 2), lo, hi, extent, 3.2);

    let picture = pull(reg);
    if (l.lights > 0 && layers.some((x) => x.radius > 3)) {
      // Isolated lights only: compared with an average over roughly a tenth of the blur grid.
      const chain = [picture], lv = Math.max(2, Math.min(6, Math.round(Math.log2(Math.max(width, height) / 90))));
      for (let i = 0; i < lv && Math.min(chain[i].w, chain[i].h) > 4; i++) chain.push(gpu.run('half', { w: (chain[i].w + 1) >> 1, h: (chain[i].h + 1) >> 1 }, { uA: chain[i] }));
      const lit = gpu.run('lensLights', reg, { uA: picture, uB: chain.at(-1)! }, { uScale: 2 ** (chain.length - 1), uAmount: l.lights });
      gpu.free(...chain); picture = lit;
    }
    const behind = lo < -EPS ? this.fill(picture) : picture;

    // Frame centre in frame pixels, for the direction and height of the image field.
    const det = m[0] * m[3] - m[1] * m[2], ux = (width - 1) / 2 - m[4], uy = (height - 1) / 2 - m[5], centre = [(m[3] * ux - m[1] * uy) / det + 0.5, (m[0] * uy - m[2] * ux) / det + 0.5], field = 2 / Math.hypot(width, height);
    const dx = outer.x - reg.x, dy = outer.y - reg.y;
    let acc: Tex | null = null;
    for (const y of layers) {
      const src = y.behind ? behind : picture, over = (uB: Tex, u: Parameters<GPU['run']>[3]) => { const n = gpu.run('lensOver', outer, { uA: acc ?? uB, uB }, { uFirst: !acc, uSharp: false, uThis: y.own, uNext: y.next, ...u }); gpu.free(acc); acc = n; };
      if (y.c === 0) { over(src, { uSharp: true, uOrg: [dx, dy] }); continue; }
      const s = y.step, size = { w: Math.ceil(reg.w / s), h: Math.ceil(reg.h / s) }, u = { uStep: s, uThis: y.own, uNext: y.next };
      const a = gpu.run('lensLayer', size, { uA: src }, { ...u, uPart: 0 }), b = gpu.run('lensLayer', size, { uA: src }, { ...u, uPart: 1 });
      const ox = Math.max(0, Math.floor(dx / s) - 1), oy = Math.max(0, Math.floor(dy / s) - 1), part = { w: Math.min(size.w, Math.ceil((dx + outer.w) / s) + 1) - ox, h: Math.min(size.h, Math.ceil((dy + outer.h) / s) + 1) - oy };
      const cells = [a];
      while (2 ** (cells.length - 1) < y.reach) { const t = cells.at(-1)!; cells.push(gpu.run('half', { w: (t.w + 1) >> 1, h: (t.h + 1) >> 1 }, { uA: t })); }
      const spread = gpu.run('lensSpread', part, { uA: a, uB: b, uAny: cells.at(-1)!, uSpot: this.spot(lens, N, y.c / pxPerMM, y.radius / s) }, {
        uReach: y.reach, uCell: 2 ** (cells.length - 1), uOrg: [ox, oy], uUnit: s, uCentre: [centre[0] - reg.x, centre[1] - reg.y], uThisC: Math.abs(y.c), uRadius: y.radius / s, uField: field,
      }, Math.ceil((part.w * part.h * y.reach ** 2 * 3.2) / 1.5e8));
      gpu.free(b, ...cells);
      over(spread, { uStep: s, uOrg: [dx - ox * s, dy - oy * s] });
      gpu.free(spread);
    }
    const flux = lens.flux[f0].map((v, i) => lerp(v, lens.flux[f1][i], ft));
    const out = gpu.run('lensFinish', outer, { uA: acc!, uB: picture }, { uOrg: [dx, dy], uPos: [outer.x, outer.y], uCentre: centre, uField: field, uVignette: l.vignette, uFlux: flux, uFluxAt: lens.fluxFields });
    gpu.free(acc, picture, behind === picture ? null : behind);
    return out;
  }

  /** Disparity range below a frame rectangle, with the margin the edge-aware upsampling can reach. */
  private range(m: Affine, _f: { width: number; height: number }, r: Region, kx: number, ky: number): [number, number] {
    const { map } = this.depth!, xs = [r.x, r.x + r.w], ys = [r.y, r.y + r.h], px: number[] = [], py: number[] = [];
    for (const x of xs) for (const y of ys) { px.push((m[0] * x + m[1] * y + m[4]) * kx); py.push((m[2] * x + m[3] * y + m[5]) * ky); }
    const x0 = Math.max(0, Math.floor(Math.min(...px)) - 3), x1 = Math.min(map.width - 1, Math.ceil(Math.max(...px)) + 3), y0 = Math.max(0, Math.floor(Math.min(...py)) - 3), y1 = Math.min(map.height - 1, Math.ceil(Math.max(...py)) + 3);
    let lo = Infinity, hi = -Infinity;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = map.disparity[y * map.width + x]; if (v < lo) lo = v; if (v > hi) hi = v; }
    return [lo, hi];
  }
  /** Rebuilds what foreground objects hide, so that their soft edges have something to reveal. */
  private fill(picture: Tex): Tex {
    const gpu = this.gpu, done = [0, 1].map((uPart) => {
      const chain = [gpu.run('lensHole', picture, { uA: picture }, { uPart })];
      while (Math.max(chain.at(-1)!.w, chain.at(-1)!.h) > 2) { const t = chain.at(-1)!; chain.push(gpu.run('half', { w: (t.w + 1) >> 1, h: (t.h + 1) >> 1 }, { uA: t })); }
      let t = chain.pop()!;
      while (chain.length) { const a = chain.pop()!, n = gpu.run('lensPush', a, { uA: a, uB: t }); gpu.free(a, t); t = n; }
      return t;
    });
    const out = gpu.run('lensClean', picture, { uA: picture, uB: done[0], uC: done[1] });
    gpu.free(...done);
    return out;
  }
  /** Spot for one aperture and CoC, averaged down to about the resolution it is used at. Third axis: image height. */
  private spot(lens: LensData, N: number, mm: number, radius: number): Tex {
    const n = Math.min(lens.kernel, Math.max(6, 2 * Math.ceil(radius * 1.25))), key = `${lens.id}|${N.toFixed(3)}|${mm.toFixed(4)}|${n}`, hit = this.spots.get(key);
    if (hit) { this.spots.delete(key); this.spots.set(key, hit); return hit; }
    const K = lens.kernel, F = lens.fields.length, D = lens.defocusMM.length, Z = 7, [f0, f1, ft] = bracket(lens.fNumbers, N), [d0, d1, dt] = bracket(lens.defocusMM, traced(lens.defocusMM, mm)), out = new Float32Array(n * n * Z * 4);
    const parts: [number, number, number][] = [[f0, d0, (1 - ft) * (1 - dt)], [f1, d0, ft * (1 - dt)], [f0, d1, (1 - ft) * dt], [f1, d1, ft * dt]];
    for (let z = 0; z < Z; z++) {
      const [h0, h1, ht] = bracket(lens.fields, z / (Z - 1)), at = z * n * n * 4, sum = [0, 0, 0];
      for (const [f, d, w] of parts) for (const [h, u] of [[h0, 1 - ht], [h1, ht]]) if (w * u > 0) {
        const o = ((f * D + d) * F + h) * K * K * 3;
        let total = 0;
        for (let i = 0; i < K * K; i++) total += lens.spots[o + i * 3 + 1] ** 2;
        for (let y = 0; y < K; y++) for (let x = 0; x < K; x++) {
          // Bilinear splat; a plain box average when shrinking by whole factors.
          const gx = ((x + 0.5) / K) * n - 0.5, gy = ((y + 0.5) / K) * n - 0.5, ix = Math.floor(gx), iy = Math.floor(gy);
          for (let q = 0; q < 4; q++) {
            const X = ix + (q & 1), Y = iy + (q >> 1), k = ((q & 1 ? gx - ix : 1 - gx + ix) * (q >> 1 ? gy - iy : 1 - gy + iy) * w * u) / total;
            if (X < 0 || Y < 0 || X >= n || Y >= n) continue;
            for (let c = 0; c < 3; c++) { const v = lens.spots[o + (y * K + x) * 3 + c] ** 2 * k; out[at + (Y * n + X) * 4 + c] += v; sum[c] += v; }
          }
        }
      }
      for (let i = 0; i < n * n; i++) for (let c = 0; c < 3; c++) out[at + i * 4 + c] *= (n * n) / 4 / sum[c]; // density over the unit square [-1, 1]²
    }
    const t = this.gpu.uploadVolume(out, n, n, Z);
    this.spots.set(key, t);
    if (this.spots.size > 80) { const [k, old] = this.spots.entries().next().value!; this.gpu.free(old); this.spots.delete(k); }
    return t;
  }
}

/** Layers from far to near; every CoC belongs to at most two neighbours whose weights add up to one. */
export function makeLayers(top: number, lo: number, hi: number, extent: (c: number) => number, texels: number): Layer[] {
  const c: number[] = [];
  for (let v = FIRST_PX; v < top; v *= RATIO) c.push(v);
  c.push(top);
  const all: [number, number] = [-1e30, -1e29], none: [number, number] = [1e29, 1e30], n = c.length;
  const done = (o: Omit<Layer, 'step' | 'radius' | 'reach'>): Layer => {
    const small = Math.min(Math.abs(o.lo), Math.abs(o.hi)), level = Math.min(6, Math.max(0, Math.floor(Math.log2(Math.max(small / texels, 1))))), step = 2 ** level;
    // Sources use the shape of the layer's own CoC scaled to theirs, so the reach follows from that ratio.
    const radius = o.c ? extent(o.c) : 0, wide = o.c ? (radius * Math.max(Math.abs(o.lo), Math.abs(o.hi))) / Math.abs(o.c) : 0;
    return { ...o, step, radius, reach: Math.max(1, Math.ceil(wide / step + 0.5)) };
  };
  const out: Layer[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(done({ c: c[i], lo: i ? c[i - 1] : 0, hi: c[Math.min(i + 1, n - 1)], own: [i ? c[i - 1] : 0, c[i]], next: i === n - 1 ? none : [c[i], c[i + 1]], behind: true }));
  out.push(done({ c: 0, lo: 0, hi: c[0], own: all, next: [0, c[0]], behind: true }));
  for (let i = 0; i < n; i++) out.push(done({ c: -c[i], lo: -c[Math.min(i + 1, n - 1)], hi: i ? -c[i - 1] : 0, own: i === n - 1 ? all : [-c[i + 1], -c[i]], next: i ? [-c[i], -c[i - 1]] : [-1.5 * EPS, -EPS], behind: false }));
  return out.filter((l) => l.c === 0 || (l.c > 0 ? l.lo < hi : l.hi > lo && lo < -EPS));
}
