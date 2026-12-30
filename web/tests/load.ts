import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSpectralData, parseProfile, setSpectralData, type Profile } from '../src/engine/data';

const dir = fileURLToPath(new URL('../public/engine/', import.meta.url));
const json = (p: string) => JSON.parse(readFileSync(dir + p, 'utf8'));
export function loadEngineData() {
  const b = readFileSync(dir + 'hanatos2025_spectra.bin');
  const d = buildSpectralData(json('spectral_tables.json'), b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, json('neutral_print_filters.json'));
  setSpectralData(d);
  return d;
}
export const loadProfile = (s: string): Profile => parseProfile(json(`profiles/${s}.json`));
export const loadBaselines = () => JSON.parse(readFileSync(fileURLToPath(new URL('../../ios/Packages/SpektrafilmCore/Tests/SpektrafilmCoreTests/Fixtures/baselines.json', import.meta.url)), 'utf8')).cases;
