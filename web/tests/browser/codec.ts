/** Runs in Chromium: exports through the real worker, re-imports every file and compares pixels; then opens sample files. */
import { RenderClient } from '../../src/render/client';
import { baseRecipe } from '../../src/engine/params';
import { FORMATS, type ExportOptions, defaultExport, isLossless } from '../../src/codec/formats';
import { decodeFile } from '../../src/codec/decode';
import { encodePNG } from '../../src/codec/png';
import { writeICC } from '../../src/codec/icc';

const W = 200, H = 140, log: string[] = [];
let ok = true;
const note = (good: boolean, s: string) => { ok &&= good; log.push(`${good ? 'ok  ' : 'FAIL'} ${s}`); };
const px = new Uint16Array(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) px[(y * W + x) * 3 + c] = Math.round(65535 * (0.5 + 0.3 * Math.sin(x / 17 + c) + 0.17 * Math.cos(y / 11 - c)));
/** Working-space values of an image, for format-independent comparison. */
async function linear(b: Blob, name: string) {
  const { image: i, ...info } = await decodeFile(b, name), out = new Float32Array(i.width * i.height * 3), m = i.toWorking;
  for (let k = 0; k < i.width * i.height; k++) {
    const v = [0, 1, 2].map((c) => { const s = i.data[k * i.channels + c]; return i.curve ? i.curve[(i.data instanceof Float32Array ? Math.round(s * 65535) : s) * 3 + c] : s; });
    for (let c = 0; c < 3; c++) out[k * 3 + c] = m[c][0] * v[0] + m[c][1] * v[1] + m[c][2] * v[2];
  }
  return { ...info, width: i.width, height: i.height, orientation: i.orientation, out };
}
const worst = (a: Float32Array, b: Float32Array) => { let m = 0, s = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(Math.cbrt(Math.max(a[i], 0)) - Math.cbrt(Math.max(b[i], 0))); m = Math.max(m, d); s += d; } return [m, s / a.length]; };

async function main() {
  const part = new URLSearchParams(location.search).get('part');
  const png = new Blob([await encodePNG(px, W, H, writeICC('Display P3'), null)], { type: 'image/png' });
  if (part === 'files') {
    const files = await (await fetch('/tests/browser/samples/index.json')).json() as { name: string; width: number; height: number; rgb?: number[]; tol?: number }[];
    const client = new RenderClient();
    await client.call('init', { base: new URL('/', location.href).href });
    for (const f of files) {
      try {
        const blob = await (await fetch(`/tests/browser/samples/${f.name}`)).blob(), d = await linear(blob, f.name), turned = d.orientation >= 5;
        const size = (turned ? [d.height, d.width] : [d.width, d.height]).join('x') === `${f.width}x${f.height}`;
        const info = await client.call('open', { file: blob, name: f.name }), r = baseRecipe();
        r.bypass = true; r.output.space = 'sRGB';
        const { blob: out } = await client.call('export', { recipe: r, options: { ...defaultExport('png'), depth: 8, space: 'sRGB' } });
        const bmp = await createImageBitmap(out), c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
        c.drawImage(bmp, 0, 0);
        const p = [...c.getImageData(Math.floor(bmp.width / 4), Math.floor(bmp.height / 4), 1, 1).data.slice(0, 3)];
        const good = !f.rgb || p.every((v, i) => Math.abs(v - f.rgb![i]) <= (f.tol ?? 3));
        note(size && good && info.width === f.width, `${f.name}: ${info.kind} ${info.bits}-bit ${info.width}x${info.height} "${info.profile}" [${info.notices}] top-left ${p}${f.rgb ? ` expected ${f.rgb}` : ''}`);
      } catch (e) { note(false, `${f.name}: ${e}`); }
    }
    return { ok, log };
  }
  const client = new RenderClient();
  log.push(JSON.stringify(await client.call('init', { base: new URL('/', location.href).href })));
  await client.call('open', { file: png, name: 'a.png' });
  const src = await linear(png, 'a.png'), r = baseRecipe();
  r.bypass = true;
  for (const f of FORMATS) for (const depth of f.depths) for (const lossless of f.lossless === 'optional' ? [true, false] : [f.lossless === 'always']) {
    const o: ExportOptions = { ...defaultExport(f.id), depth, lossless, quality: 95 }, tag = `${f.id} ${depth}-bit ${lossless ? 'lossless' : 'q95'} ${o.space}`;
    try {
      const t = performance.now(), { blob, width, height } = await client.call('export', { recipe: r, options: o });
      if (f.id === 'exr') { note(width === W && height === H && blob.size > 1000, `${tag} ${blob.size} bytes (values checked in codec.test.ts)`); continue; }
      const back = await linear(blob, `x.${f.ext}`), [max, mean] = worst(src.out, back.out);
      const lim = o.space !== 'Display P3' ? [1, 0.02] : lossless ? (depth === 8 ? [0.004, 0.002] : [0.0012, 0.0003]) : [0.05, 0.01];
      note(max <= lim[0] && mean <= lim[1] && isLossless(o) === lossless, `${tag} ${blob.size} bytes ${Math.round(performance.now() - t)} ms, read back as "${back.profile}" ${back.bits}-bit max=${max.toFixed(5)} mean=${mean.toFixed(5)}`);
    } catch (e) { note(false, `${tag}: ${e}`); }
  }
  return { ok, log };
}
(window as never as { result: unknown }).result = main().catch((e) => ({ ok: false, log: [...log, String(e?.stack ?? e)] }));
