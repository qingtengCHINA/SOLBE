// Copies the depth model and its runtime from node_modules, too.
// Copies the engine's spectral data from the Swift package and derives a small stock catalogue for the UI.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(web, '..');
const src = join(repo, 'ios/Packages/SpektrafilmCore/Sources/SpektrafilmCore/Resources');
const out = join(web, 'public/engine');
mkdirSync(join(out, 'profiles'), { recursive: true });

const catalogue = [];
for (const f of readdirSync(join(src, 'profiles')).filter((f) => f.endsWith('.json')).sort()) {
  const p = JSON.parse(readFileSync(join(src, 'profiles', f), 'utf8'));
  // Whitespace is dropped; values are untouched.
  writeFileSync(join(out, 'profiles', f), JSON.stringify(p));
  const i = p.info, E = p.data.log_exposure, D = p.data.density_curves, n = 28;
  const trace = [0, 1, 2].map((c) => Array.from({ length: n }, (_, k) => {
    const v = D[Math.round((k * (E.length - 1)) / (n - 1))][c];
    return v === null ? null : Number(v.toFixed(3));
  }));
  catalogue.push({
    stock: i.stock, name: i.name, type: i.type, support: i.support, stage: i.stage, use: i.use, antihalation: i.antihalation,
    targetPrint: i.target_print ?? null, referenceIlluminant: i.reference_illuminant, viewingIlluminant: i.viewing_illuminant, trace,
  });
}
writeFileSync(join(out, 'catalogue.json'), JSON.stringify(catalogue));
for (const f of ['spectral_tables.json', 'hanatos2025_spectra.bin']) cpSync(join(src, f), join(out, f));
cpSync(join(src, 'filters/neutral_print_filters.json'), join(out, 'neutral_print_filters.json'));

mkdirSync(join(out, 'lenses'), { recursive: true });
for (const f of readdirSync(join(web, 'lenses'))) cpSync(join(web, 'lenses', f), join(out, 'lenses', f));

// Depth model for lens blur (Depth Anything V2 Small, Apache-2.0), and the runtime that executes it. Both are served by the site itself.
const model = 'depth-anything-v2-small-q4f16.onnx', bytes = readFileSync(join(web, 'node_modules/img-auto-parallax/models', model));
if (createHash('sha256').update(bytes).digest('hex') !== 'eca72971aea64216d767c70c534160de53b5435b588d362bac6dbd5a73f9bf1e') throw new Error(`${model}: unexpected contents`);
mkdirSync(join(web, 'public/models'), { recursive: true });
writeFileSync(join(web, 'public/models', model), bytes);
// Saved as .js because not every host serves .mjs as a script.
for (const [f, as] of [['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.js'], ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.wasm']]) cpSync(join(web, 'node_modules/onnxruntime-web/dist', f), join(web, 'public/models', as));

// Licence texts served with the site.
const texts = join(web, 'public/licenses'), read = (...p) => readFileSync(join(...p), 'utf8').trim();
mkdirSync(texts, { recursive: true });
const put = (name, ...parts) => writeFileSync(join(texts, name), parts.join(`\n\n${'-'.repeat(78)}\n\n`) + '\n');
const pkg = (name, file = 'LICENSE') => {
  const p = JSON.parse(read(web, 'node_modules', name, 'package.json'));
  return `${p.name} ${p.version} (${p.license})\n\n${read(web, 'node_modules', name, file)}`;
};
put('GPL-3.0.txt', read(repo, 'LICENSE'));
put('Apache-2.0.txt', read(repo, 'APACHE-2.0.txt'));
put('LGPL-2.1.txt', read(web, 'licenses/LGPL-2.1.txt'));
put('spektrafilm-CC-BY-SA-4.0.txt', read(repo, 'SPEKTRAFILM_LICENSE.txt'));
put('CHANGELOG.txt', read(repo, 'CHANGELOG.txt'));
put('third-party-notices.txt', read(repo, 'THIRD_PARTY_NOTICES.md'));
for (const f of ['pin-ui.txt', 'lucide.txt']) put(f, read(web, 'licenses', f));
put('interface.txt', ...['react', 'react-dom', 'scheduler', 'zustand'].map((n) => pkg(n)), ...['motion', 'framer-motion', 'motion-dom', 'motion-utils'].map((n) => pkg(n, 'LICENSE.md')));
put('codecs.txt',
  pkg('@jsquash/jpeg'), read(web, 'node_modules/@jsquash/jpeg/codec/LICENSE.codec.md'), pkg('@jsquash/webp'), read(web, 'node_modules/@jsquash/webp/codec/LICENSE.codec.md'),
  pkg('@jsquash/avif'), read(web, 'licenses/avif-codec.txt'), pkg('@jsquash/jxl'), read(web, 'licenses/jpeg-xl-codec.txt'), pkg('wasm-feature-detect'), pkg('utif2'), pkg('pako'));
{
  const p = JSON.parse(read(web, 'node_modules/onnxruntime-web/package.json'));
  put('depth.txt', `Depth Anything V2 Small (depth-anything-v2-small-q4f16.onnx, sha256 eca72971...f9bf1e)
By Lihe Yang, Bingyi Kang, Zilong Huang, Zhen Zhao, Xiaogang Xu, Jiashi Feng and Hengshuang Zhao.
https://github.com/DepthAnything/Depth-Anything-V2 - Apache License 2.0, reproduced below.
ONNX export with q4f16 quantisation from https://huggingface.co/onnx-community/depth-anything-v2-small, unmodified,
obtained through the npm package img-auto-parallax. Only the Small model is under Apache-2.0.`, read(web, 'node_modules/img-auto-parallax/models/LICENSE-2.0.txt'), `onnxruntime-web ${p.version} (${p.license})\n\n${read(web, 'licenses/onnxruntime.txt')}`);
}
put('libheif.txt', pkg('libheif-js'), read(repo, 'LICENSE'));
{
  const p = JSON.parse(read(web, 'node_modules/libraw-wasm/package.json'));
  put('libraw.txt', `libraw-wasm ${p.version}: ${p.license} licence as declared in its package.json (the package ships no licence file).\nIt contains a WebAssembly build of LibRaw (https://www.libraw.org) by LibRaw LLC, which is dual licensed\nLGPL-2.1 / CDDL-1.0 and used here under LGPL-2.1, reproduced below.
Change: two dynamically generated functions in the JavaScript glue are replaced at build time (scripts/libraw-csp.ts).`, read(web, 'licenses/LGPL-2.1.txt'));
}
writeFileSync(join(out, 'NOTICE.txt'), `Film engine data for SOLBE Web

profiles/ and catalogue.json: from spektrafilm 0.3.3 by Andrea Volpato
(https://github.com/andreavolpato/spektrafilm), CC BY-SA 4.0.
See ../licenses/spektrafilm-CC-BY-SA-4.0.txt. Changes: whitespace removed;
catalogue.json holds each profile's description and a shortened density curve
rounded to three decimals. Earlier changes: ../licenses/CHANGELOG.txt.

spectral_tables.json, hanatos2025_spectra.bin, neutral_print_filters.json:
see ../licenses/third-party-notices.txt for sources and terms. Redistribution
terms of some underlying scientific datasets are not independently confirmed.
`);
cpSync(join(repo, 'icon.png'), join(web, 'public/icon.png'));
console.log(`engine assets: ${catalogue.length} profiles`);
