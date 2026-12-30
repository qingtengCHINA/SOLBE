/** Runs in Chromium: lens blur against the thin-lens formula, energy conservation, and tiles against the whole frame. */
import { baseRecipe } from '../../src/engine/params';
import { Engine } from '../../src/render/engine';
import type { SourceImage } from '../../src/render/source';

type Pixel = (x: number, y: number) => [number, number, number];
const picture = (w: number, h: number, f: Pixel): SourceImage => {
  const d = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 3);
  return { width: w, height: h, channels: 3, data: d, toWorking: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], curve: null, orientation: 1 };
};
async function main() {
  const log: string[] = [], part = new URLSearchParams(location.search).get('part');
  let ok = true;
  const check = (name: string, v: number, lo: number, hi: number) => { const g = v >= lo && v <= hi; ok &&= g; log.push(`${g ? 'ok  ' : 'FAIL'} ${name} ${v.toPrecision(4)} (${lo} – ${hi})`); };
  const E = new Engine(new URL('/', location.href).href);
  await E.load();
  const depth = (w: number, h: number, f: (x: number, y: number) => number) => { const g = E.upright(w, h), d = new Float32Array(w * h); for (let i = 0; i < d.length; i++) d[i] = f((i % w + 0.5) / w, (Math.floor(i / w) + 0.5) / h); E.setDepth({ width: w, height: h, disparity: d, guide: g }); };
  const recipe = () => { const r = baseRecipe(); r.bypass = true; r.lens = { on: true, model: 'hc80', aperture: 2, focusX: 0.05, focusY: 0.05, amount: 2, lights: 0, vignette: 0 }; r.output.space = 'ProPhoto RGB'; return r; };
  const render = (r = recipe(), tile?: number) => E.render(r, { format: 'f32', linear: true, tile });

  if (part === 'optics') {
    // Far plane out of focus with one point of light in the middle; the focus point sits on a near strip at the left.
    const W = 600, H = 400;
    E.setSource(picture(W, H, (x, y) => (x === 300 && y === 200 ? [1000, 1000, 1000] : [0.1, 0.1, 0.1])));
    depth(150, 100, (x) => (x < 0.2 ? 0.8 : 0.1));
    const { data } = await render();
    let sum = 0, r2 = 0, flat = 0, far = 0;
    for (let y = 100; y < 300; y++) for (let x = 200; x < 400; x++) { const v = data[(y * W + x) * 3 + 1] - 0.1, d = (x - 300) ** 2 + (y - 200) ** 2; sum += v; r2 += v * d; if (v > 1e-3) far = Math.max(far, Math.sqrt(d)); }
    for (let y = 0; y < 60; y++) for (let x = 0; x < W; x++) flat = Math.max(flat, Math.abs(data[(y * W + x) * 3 + 1] - 0.1));
    // c = f²/(2N) · Δdisparity · amount, distances scaled by 51/28; a filled disc has an rms radius of c/√2.
    const f = 51.087, c = ((f * 28) / 4 / 1000) * 0.7 * 2 * (Math.hypot(W, H) / 43.266);
    log.push(`     expected CoC radius ${c.toFixed(2)} px, rms ${Math.sqrt(r2 / sum).toFixed(2)} px, edge ${far.toFixed(1)} px`);
    check('light energy', sum / 999.9, 0.93, 1.07);
    check('disc size / formula', Math.sqrt(r2 / sum) / (c / Math.SQRT2), 0.9, 1.15);
    check('flat area error', flat, 0, 1e-4);
    // Slightly out of focus: the spot has to shrink with the defocus.
    const slight = recipe(); slight.lens.amount = 0.5;
    const n = (await render(slight)).data;
    let e = 0, q = 0;
    for (let y = 180; y < 220; y++) for (let x = 280; x < 320; x++) { const v = n[(y * W + x) * 3 + 1] - 0.1; e += v; q += v * ((x - 300) ** 2 + (y - 200) ** 2); }
    check('small disc size / formula', Math.sqrt(q / e) / (c / 4 / Math.SQRT2), 0.8, 1.35);
    const sharp = recipe(); sharp.lens.focusX = 0.5; sharp.lens.focusY = 0.5;
    const s = await render(sharp);
    check('focused light untouched', s.data[(200 * W + 300) * 3], 999.9, 1000.1);
  } else if (part === 'large') {
    const W = 3000, H = 2000;
    E.setSource(picture(W, H, (x, y) => [((x >> 6) + (y >> 6)) & 1 ? 0.4 : 0.1, 0.2, x / W]));
    depth(518, 350, (u, v) => (Math.hypot(u - 0.5, v - 0.5) < 0.2 ? 0.6 : u));
    const r = recipe(); r.lens.focusX = 0.5; r.lens.focusY = 0.5; r.lens.lights = 0.5; r.lens.vignette = 0.5;
    const t0 = performance.now();
    await E.render(r, { format: 'u8', onProgress: (p) => console.warn(`${Math.round(p * 100)}% ${Math.round(performance.now() - t0)} ms`) });
  } else {
    const W = 1200, H = 800, scene: Pixel = (x, y) => {
      const u = x / W, v = y / H, chk = ((x >> 5) + (y >> 5)) & 1;
      if (u < 0.22 + 0.04 * Math.sin(v * 9)) return chk ? [0.05, 0.3, 0.08] : [0.02, 0.18, 0.04];
      if (Math.hypot((u - 0.55) * 1.5, v - 0.55) < 0.24) { const t = ((x >> 3) + (y >> 3)) & 1; return t ? [0.7, 0.35, 0.2] : [0.5, 0.2, 0.12]; }
      if (x % 90 < 5 && y % 70 < 5 && v < 0.6) return [1, 0.95, 0.8];
      return v > 0.75 ? (chk ? [0.22, 0.2, 0.18] : [0.16, 0.15, 0.14]) : [0.03 + 0.05 * u, 0.05, 0.12 + 0.05 * v];
    };
    E.setSource(picture(W, H, scene));
    depth(300, 200, (u, v) => (u < 0.22 + 0.04 * Math.sin(v * 9) ? 0.95 : Math.hypot((u - 0.55) * 1.5, v - 0.55) < 0.24 ? 0.5 : v > 0.75 ? 0.1 + (v - 0.75) * 2 : 0.05));
    const r = recipe(); r.lens.focusX = 0.55; r.lens.focusY = 0.55; r.lens.amount = 3; r.lens.lights = 0.6; r.lens.vignette = 0.5;
    const t0 = performance.now(), whole = await render(r, 4096), t1 = performance.now();
    if (part === 'tiles') {
      const tiles = await render(r, 330);
      let max = 0, sum = 0, at = 0;
      for (let i = 0; i < whole.data.length; i++) { const e = Math.abs(whole.data[i] - tiles.data[i]); if (e > max) { max = e; at = i; } sum += e; }
      log.push(`     at ${(at / 3 | 0) % W}, ${(at / 3 / W) | 0}`);
      check('tiles vs whole, largest difference', max, 0, 0.02); check('tiles vs whole, mean', sum / whole.data.length, 0, 1e-4);
    }
    log.push(`     ${Math.round(t1 - t0)} ms`);
    if (part === 'look') for (const d of [false, true]) {
      r.output.space = 'sRGB';
      const { bitmap } = await E.preview(r, 1200, false, d), c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height; c.getContext('2d')!.drawImage(bitmap, 0, 0); document.body.append(c);
    }
  }
  const e = E.gpu.gl.getError(); ok &&= e === 0; log.push(`gl error ${e}`);
  return { ok, log };
}
(window as never as { result: unknown }).result = main().catch((e) => ({ ok: false, log: [String(e?.stack ?? e)] }));
