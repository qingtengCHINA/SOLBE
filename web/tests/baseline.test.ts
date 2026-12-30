import { beforeAll, describe, expect, it } from 'vitest';
import { applyStockSpecifics, baseRecipe, withoutSpatialAndRandom } from '../src/engine/params';
import { referenceRender, type Tap } from '../src/engine/reference';
import type { SpectralData } from '../src/engine/data';
import { loadBaselines, loadEngineData, loadProfile } from './load';

let data: SpectralData;
beforeAll(() => { data = loadEngineData(); });

describe('matches the upstream spektrafilm baselines', () => {
  for (const c of loadBaselines()) {
    it(c.case_id, () => {
      const film = loadProfile(c.film_profile), print = loadProfile(c.print_profile);
      const r = withoutSpatialAndRandom(applyStockSpecifics(baseRecipe(c.film_profile, c.print_profile), film.info, data.neutralFilters));
      r.spectral.surface = c.params.apply_hanatos2025_adaptation_surface;
      expect(r.enlarger.neutralY).toBeCloseTo(c.params.y_filter_neutral, 10);
      const out = referenceRender(c.input_rgb, film, print, r, 'ProPhoto RGB', (c.taps_collect ?? 'rgb_out') as Tap);
      let worst = 0;
      c.live_python_output.forEach((e: number, i: number) => { worst = Math.max(worst, Math.abs(out[i] - e) / (1e-6 + 1.5e-3 * Math.abs(e))); });
      console.log(c.case_id, 'worst error / tolerance =', worst.toFixed(4));
      expect(worst).toBeLessThan(1);
    });
  }
});
