/** Runs in Chromium: checks the WebGL2 pipeline against the double-precision reference and tiles against the whole frame. */
import { Engine } from '../../src/render/engine';
import { type SourceImage } from '../../src/render/source';
import { type Recipe, applyStockSpecifics, baseRecipe, withoutSpatialAndRandom } from '../../src/engine/params';
import { applyScannerDefaults } from '../../src/engine/scanner';
import { spectral } from '../../src/engine/data';
import { referenceRender } from '../../src/engine/reference';

const picture = (w: number, h: number, spots = true): SourceImage => {
  const d = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h, e = 2 ** (9 * v - 7), hue = u * 2 * Math.PI, s = 0.45 * Math.abs(Math.sin(5 * u));
    const spot = spots && Math.hypot(x - w * 0.7, y - h * 0.3) < h * 0.03 ? 12 : 0;
    for (let c = 0; c < 3; c++) d[(y * w + x) * 3 + c] = e * (0.5 + s * Math.cos(hue - (c * 2 * Math.PI) / 3)) + spot;
  }
  return { width: w, height: h, channels: 3, data: d, toWorking: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], curve: null, orientation: 1 };
};
const diff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let max = 0, sum = 0;
  for (let i = 0; i < a.length; i++) { const e = Math.abs(a[i] - b[i]); max = Math.max(max, e); sum += e; }
  return { max, mean: sum / a.length };
};
async function main() {
  const log: string[] = [];
  const E = new Engine(new URL('/', location.href).href);
  await E.load();
  const recipe = async (film: string, print: string, f?: (r: Recipe) => void) => {
    const r = applyStockSpecifics(baseRecipe(film, print), (await E.profile(film)).info, spectral().neutralFilters);
    f?.(r);
    return r;
  };
  let ok = true;
  const part = new URLSearchParams(location.search).get('part');
  const check = (name: string, d: { max: number; mean: number }, max: number, mean: number) => { const good = d.max <= max && d.mean <= mean; ok &&= good; log.push(`${good ? 'ok  ' : 'FAIL'} ${name}  max=${d.max.toExponential(2)} mean=${d.mean.toExponential(2)}`); };

  const small = picture(96, 64);
  const smooth = picture(96, 64, false);
  const scan = (r: Recipe) => { r.scanFilm = true; applyScannerDefaults(r, 'hs1800'); r.camera.formatMM = 0.01; };
  const cases: [string, string, string, ((r: Recipe) => void)?][] = [
    ['print', 'kodak_portra_400', 'kodak_portra_endura'],
    ['print mallett ev', 'kodak_gold_200', 'kodak_2383', (r) => { r.spectral.method = 'mallett2019'; r.camera.ev = 1; r.paper.morph = true; r.paper.fast = 1.2; r.paper.exhaustion = 0.4; }],
    ['negative scan', 'kodak_portra_400', 'kodak_portra_endura', scan],
    ['slide scan', 'fujifilm_velvia_100', 'kodak_portra_endura', scan],
    ...(['off', 'aces_rgc', 'oklrab', 'jzazbz', 'cam16ucs'] as const).map((g): [string, string, string, (r: Recipe) => void] => [`gamut ${g}`, 'kodak_ektar_100', 'kodak_portra_endura', (r) => { r.output.gamut = g; r.output.space = 'Display P3'; }]),
  ];
  for (const [name, film, print, f] of part === 'reference' ? cases : []) {
    const r = withoutSpatialAndRandom(await recipe(film, print, f));
    if (r.scanFilm) r.camera.formatMM = 35;
    const input = r.scanFilm ? smooth : small; // the sensor grid mixes neighbours, so scans use a picture without hard edges
    E.setSource(input);
    const gpu = await E.render(r, { format: 'f32' });
    const ref = referenceRender(input.data, await E.profile(film), await E.profile(print), r);
    check(name, diff(gpu.data, ref), name.includes('cam16') ? 0.02 : 0.008, 0.0012);
  }

  const big = picture(1300, 867);
  E.setSource(big); E.proxy = 650;
  const spatial: [string, (r: Recipe) => void][] = [
    ['tiles print', (r) => { r.halation.boostEV = 2; r.camera.diffusion.active = true; r.camera.diffusion.family = 'cinebloom'; r.paper.glare = true; }],
    ['tiles scan', (r) => { r.scanFilm = true; applyScannerDefaults(r, 'sp3000'); }],
  ];
  for (const [name, f] of spatial.filter((x) => x[0] === part)) {
    const r = await recipe('kodak_portra_400', 'kodak_portra_endura', f);
    const t0 = performance.now();
    const whole = await E.render(r, { format: 'f32', tile: 4096 }), t1 = performance.now();
    const tiles = await E.render(r, { format: 'f32', tile: 500 });
    log.push(`     ${name}: ${Math.round(t1 - t0)} ms whole, ${Math.round(performance.now() - t1)} ms tiled`);
    check(name, diff(whole.data, tiles.data), 0.004, 2e-4);
    if (name === 'tiles print') check('single pass vs tiles', diff((await E.render(r, { format: 'f32' })).data, tiles.data), 0.03, 2e-3);
    const { bitmap } = await E.preview(r, 900);
    const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height; c.getContext('2d')!.drawImage(bitmap, 0, 0); document.body.append(c);
  }
  log.push(`gl error ${E.gpu.gl.getError()} float32 ${E.gpu.full}`);
  return { ok, log };
}
(window as never as { result: unknown }).result = main().catch((e) => ({ ok: false, log: [String(e?.stack ?? e)] }));
