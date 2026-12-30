// Copies the engine's spectral data from the Swift package and derives a small stock catalogue for the UI.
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
mkdirSync(join(web, 'public/licenses'), { recursive: true });
cpSync(join(repo, 'icon.png'), join(web, 'public/icon.png'));
console.log(`engine assets: ${catalogue.length} profiles`);
