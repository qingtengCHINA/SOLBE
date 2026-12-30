/** Auto exposure metering. Port of AutoExposure.swift; `rgb` is a small linear ProPhoto proxy. */
import { dot3 } from './math';
import { colorSpace } from './data';
import type { Metering } from './params';

export function meterEV(rgb: ArrayLike<number>, stride: number, w: number, h: number, method: Metering): number {
  const row = colorSpace('ProPhoto RGB').rgbToXYZ[1], n = w * h, Y = new Float64Array(n);
  for (let i = 0; i < n; i++) Y[i] = dot3(row, [rgb[i * stride], rgb[i * stride + 1], rgb[i * stride + 2]]);
  const M = Math.max(w, h);
  const radius = (i: number) => Math.hypot((((i % w) / w - 0.5) * w) / M, ((Math.floor(i / w) / h - 0.5) * h) / M);
  const weighted = (f: (i: number) => number) => {
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) { const k = f(i); a += Y[i] * k; b += k; }
    return b > 1e-12 ? a / b : Y.reduce((s, v) => s + v, 0) / n;
  };
  const measure = (): number => {
    switch (method) {
      case 'median': { const s = Y.slice().sort(); return n % 2 ? s[n >> 1] : 0.5 * (s[n / 2 - 1] + s[n / 2]); }
      case 'center_weighted': return weighted((i) => Math.exp(-(radius(i) ** 2) / 0.08));
      case 'partial': return weighted((i) => (radius(i) < 0.15 ? 1 : 0));
      case 'highlight_weighted': return weighted((i) => Y[i] * Y[i]);
      case 'matrix': {
        const ch = Math.floor(h / 5), cw = Math.floor(w / 5);
        if (!ch || !cw) return weighted(() => 1);
        return weighted((i) => {
          const c = Math.floor((i % w) / cw), r = Math.floor(Math.floor(i / w) / ch);
          return c > 4 || r > 4 ? 0 : 0.5 * (1 + Math.cos((Math.PI * Math.hypot((r - 2) / 2, (c - 2) / 2)) / Math.SQRT2));
        });
      }
      case 'multi_zone': {
        let a = 0, b = 0;
        for (const [lo, hi, k] of [[0, 0.05, 0.5], [0.05, 0.25, 0.3], [0.25, 0.5, 0.2]]) {
          let s = 0, c = 0;
          for (let i = 0; i < n; i++) { const r = radius(i); if (r >= lo && r < hi) { s += Y[i]; c++; } }
          if (c) { a += (k * s) / c; b += k; }
        }
        return b > 0 ? a / b : weighted(() => 1);
      }
      default: return weighted(() => 1);
    }
  };
  const ev = -Math.log2(measure() / 0.184);
  return Number.isFinite(ev) ? ev : 0;
}
