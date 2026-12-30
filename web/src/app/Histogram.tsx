import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { useApp } from './store';

export function Histogram() {
  const t = useT(), ref = useRef<HTMLCanvasElement>(null), bins = useApp((s) => s.preview?.bins), [open, setOpen] = useState(window.innerWidth > 900);
  useEffect(() => {
    const c = ref.current;
    if (!c || !bins || !open) return;
    const x = c.getContext('2d')!, W = c.width, H = c.height;
    x.clearRect(0, 0, W, H);
    // Scale by a high percentile so one spike does not flatten the rest.
    const top = [...bins].sort((a, b) => a - b)[Math.floor(bins.length * 0.985)] || 1;
    x.globalCompositeOperation = 'lighter';
    ['#a8382f', '#3b8a49', '#3563ad'].forEach((col, k) => {
      x.fillStyle = col; x.beginPath(); x.moveTo(0, H);
      for (let i = 0; i < 256; i++) { const v = (bins[k * 256 + Math.max(0, i - 1)] + bins[k * 256 + i] * 2 + bins[k * 256 + Math.min(255, i + 1)]) / 4; x.lineTo((i / 255) * W, H - Math.min(1, v / top) * (H - 2)); }
      x.lineTo(W, H); x.fill();
    });
    x.globalCompositeOperation = 'source-over';
  }, [bins, open]);
  return <button type="button" className="histo" data-open={open} aria-expanded={open} aria-label={t(['直方图', 'Histogram'])} onClick={() => setOpen(!open)}>{open ? <canvas ref={ref} width={344} height={128} /> : <span>RGB</span>}</button>;
}
