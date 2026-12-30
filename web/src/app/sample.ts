/** A synthetic test scene, so the film engine can be tried without a photo. Drawn here; no third-party picture is involved. */
export async function samplePhoto(): Promise<File> {
  const W = 2400, H = 1600, c = document.createElement('canvas'), x = c.getContext('2d')!;
  c.width = W; c.height = H;
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const grad = (y0: number, y1: number, stops: [number, string][]) => { const g = x.createLinearGradient(0, y0, 0, y1); stops.forEach(([p, k]) => g.addColorStop(p, k)); return g; };
  x.fillStyle = grad(0, 1000, [[0, '#2d4f86'], [0.45, '#7d93b5'], [0.75, '#e2b592'], [1, '#f7cf94']]); x.fillRect(0, 0, W, 1050);
  const sun = x.createRadialGradient(1640, 800, 0, 1640, 800, 760);
  sun.addColorStop(0, 'rgba(255,250,232,1)'); sun.addColorStop(0.075, 'rgba(255,244,214,1)'); sun.addColorStop(0.1, 'rgba(255,214,150,.6)'); sun.addColorStop(1, 'rgba(255,190,120,0)');
  x.fillStyle = sun; x.fillRect(0, 0, W, 1050);
  x.filter = 'blur(16px)';
  for (let i = 0; i < 40; i++) { const y = 130 + rnd() * 500; x.fillStyle = `rgba(255,${222 + rnd() * 26},${200 + rnd() * 40},${0.05 + rnd() * 0.16})`; x.beginPath(); x.ellipse(rnd() * W, y, 120 + rnd() * 360, 8 + rnd() * 26, 0, 0, 7); x.fill(); }
  x.filter = 'none';
  const ridge = (y: number, a: number, f: number, p: number, fill: string | CanvasGradient) => { x.fillStyle = fill; x.beginPath(); x.moveTo(0, H); for (let i = 0; i <= W; i += 6) x.lineTo(i, y + Math.sin(i * f + p) * a + Math.sin(i * f * 2.7 + p * 2) * a * 0.42 + Math.sin(i * f * 9 + p) * a * 0.08); x.lineTo(W, H); x.fill(); };
  ridge(840, 80, 0.0031, 1, '#8d93ab'); ridge(905, 62, 0.0042, 3.1, '#69748e'); ridge(965, 46, 0.0054, 5, '#46566a');
  x.fillStyle = grad(1010, H, [[0, '#c79d7c'], [0.12, '#6f7f8c'], [1, '#1d3442']]); x.fillRect(0, 1010, W, H - 1010);
  for (let i = 0; i < 900; i++) { const y = 1014 + rnd() ** 1.6 * 560, near = (y - 1010) / 560, glint = Math.abs(rnd() - 0.5) * 2; const cx = 1640 + (rnd() - 0.5) * (120 + near * 900); x.fillStyle = `rgba(255,${225 - near * 30},${180 - near * 40},${(1 - glint * 0.6) * (0.75 - near * 0.5)})`; x.fillRect(cx, y, 14 + near * 90 * rnd(), 1.5 + near * 4); }
  ridge(1390, 26, 0.0036, 0.6, grad(1340, H, [[0, '#4a5a2c'], [0.4, '#33441f'], [1, '#141c0e']]));
  for (let i = 0; i < 4200; i++) { const px = rnd() * W, y = 1385 + rnd() * 215; x.strokeStyle = `hsla(${72 + rnd() * 36},${38 + rnd() * 22}%,${14 + rnd() * 26}%,.8)`; x.lineWidth = 1 + rnd() * 1.5; x.beginPath(); x.moveTo(px, y); x.lineTo(px + (rnd() - 0.4) * 16, y - 12 - rnd() * 34); x.stroke(); }
  for (let i = 0; i < 230; i++) { const y = 1395 + rnd() * 190, r = 3 + ((y - 1390) / 200) * 9; x.fillStyle = ['#d8352b', '#e8b321', '#f1ece2', '#c65a96', '#6b62c4'][Math.floor(rnd() * 5)]; x.beginPath(); x.arc(rnd() * W, y, r * (0.7 + rnd() * 0.5), 0, 7); x.fill(); }
  // Reference patches: greys, primaries and three skin-like tones.
  const chart = ['#f3f3f2', '#c8c8c8', '#a0a0a0', '#7a7a79', '#555555', '#343434', '#383d96', '#469449', '#af363c', '#e7c71f', '#bb5695', '#0885a1', '#f0cdb6', '#c29682', '#73523f', '#d67e2c', '#505ba6', '#9dbc40'];
  x.fillStyle = '#16130f'; x.fillRect(96, 1120, 6 * 78 + 14, 3 * 78 + 14);
  chart.forEach((k, i) => { x.fillStyle = k; x.fillRect(96 + 12 + (i % 6) * 78, 1120 + 12 + Math.floor(i / 6) * 78, 68, 68); });
  const b = await new Promise<Blob>((r) => c.toBlob((v) => r(v!), 'image/png'));
  return new File([b], 'SOLBE-test-scene.png', { type: 'image/png' });
}
