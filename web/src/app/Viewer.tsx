/** Picture canvas: zoom, pan, 1:1 detail, split compare, hold for original and a loupe. */
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { type PointerEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { Icon } from '../ui/Icon';
import { region, regionOriginal, setViewSize, showsDepth } from './controller';
import { Histogram } from './Histogram';
import { fromUpright, toUpright } from './focus';
import { setPath } from './schema';
import { useApp } from './store';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
interface View { z: number; x: number; y: number }
const FIT: View = { z: 1, x: 0, y: 0 };
const LENS = 190;

const paint = (c: HTMLCanvasElement | null, b: ImageBitmap | undefined) => {
  if (!c || !b || !b.width) return;
  if (c.width !== b.width || c.height !== b.height) { c.width = b.width; c.height = b.height; }
  c.getContext('2d', { colorSpace: 'display-p3' })!.drawImage(b, 0, 0);
};

export function Viewer() {
  const t = useT(), stage = useRef<HTMLDivElement>(null), main = useRef<HTMLCanvasElement>(null), orig = useRef<HTMLCanvasElement>(null), sharp = useRef<HTMLCanvasElement>(null);
  const preview = useApp((s) => s.preview), original = useApp((s) => s.original), compare = useApp((s) => s.compare), held = useApp((s) => s.held), loupe = useApp((s) => s.loupe), recipe = useApp((s) => s.recipe), rendering = useApp((s) => s.rendering);
  const photo = useApp((s) => s.photo), depth = useApp((s) => s.depth), depthView = useApp(showsDepth), focusing = useApp((s) => s.tab === 'lens' && s.recipe.lens.on && s.depth.state === 'ready' && !s.loupe && !s.held);
  const [box, setBox] = useState({ w: 0, h: 0 }), [view, setView] = useState<View>(FIT), [split, setSplit] = useState(0.5), [detail, setDetail] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const frame = preview?.frame, dpr = Math.min(window.devicePixelRatio || 1, 3);

  useLayoutEffect(() => {
    const el = stage.current!, ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Fitted size in CSS pixels, before zoom.
  const pad = box.w < 700 ? 12 : 28, k = frame && box.w ? Math.min((box.w - pad * 2) / frame.width, (box.h - pad * 2) / frame.height) : 0;
  const w = frame ? frame.width * k : 0, h = frame ? frame.height * k : 0, one = k ? 1 / (k * dpr) : 1, maxZ = Math.max(8, one * 4);
  const bound = useCallback((v: View): View => {
    const z = clamp(v.z, 1, maxZ), mx = Math.max(0, (w * z - box.w) / 2 + 40), my = Math.max(0, (h * z - box.h) / 2 + 40);
    return z === 1 ? FIT : { z, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) };
  }, [w, h, box, maxZ]);
  const zoomAt = useCallback((f: number, cx: number, cy: number) => setView((v) => {
    const z = clamp(v.z * f, 1, maxZ), q = z / v.z, px = cx - box.w / 2, py = cy - box.h / 2;
    return bound({ z, x: px - (px - v.x) * q, y: py - (py - v.y) * q });
  }), [bound, box, maxZ]);

  useLayoutEffect(() => paint(main.current, preview?.bitmap), [preview]);
  useLayoutEffect(() => paint(orig.current, original?.bitmap), [original, compare]);
  useEffect(() => { if (w) setViewSize(Math.max(w, h) * dpr * Math.min(view.z, 1.5)); }, [w, h, dpr, view.z > 1.5]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setView(FIT), [recipe.frame.aspect, recipe.frame.rotate]);

  // Native-resolution pixels for whatever is on screen once the preview runs out of detail.
  const token = useRef(0);
  useEffect(() => {
    const id = ++token.current;
    setDetail(null);
    if (depthView || !frame || !preview || preview.draft || !w || w * view.z * dpr <= preview.bitmap.width * 1.05 || preview.bitmap.width >= frame.width) return;
    const timer = setTimeout(async () => {
      const s = k * view.z, L = box.w / 2 + view.x - (w * view.z) / 2, T = box.h / 2 + view.y - (h * view.z) / 2;
      const x = clamp(Math.floor(-L / s), 0, frame.width), y = clamp(Math.floor(-T / s), 0, frame.height);
      const r = { x, y, w: Math.min(frame.width, Math.ceil((box.w - L) / s)) - x, h: Math.min(frame.height, Math.ceil((box.h - T) / s)) - y };
      if (r.w < 8 || r.h < 8 || r.w > 2400 || r.h > 2400) return;
      try {
        const b = await region(recipe, r);
        if (token.current === id) { paint(sharp.current, b); setDetail(r); }
        b.close();
      } catch { /* the preview stays visible */ }
    }, 260);
    return () => clearTimeout(timer);
  }, [preview, view, box, recipe, depthView]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = stage.current!, wheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || !e.shiftKey) zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : e.deltaMode ? 0.05 : 0.0022)), e.clientX - b.left, e.clientY - b.top);
      else setView((v) => bound({ ...v, x: v.x - e.deltaX - e.deltaY }));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt, bound]);
  useEffect(() => {
    const f = (e: Event) => { const a = (e as CustomEvent<string>).detail; if (a === 'fit') setView(FIT); else if (a === 'one') setView(bound({ z: one, x: 0, y: 0 })); else zoomAt(a === 'in' ? 1.4 : 1 / 1.4, box.w / 2, box.h / 2); };
    window.addEventListener('solbe:zoom', f);
    return () => window.removeEventListener('solbe:zoom', f);
  }, [zoomAt, bound, one, box]);

  const pts = useRef(new Map<number, { x: number; y: number }>());
  const tap = useRef<{ x: number; y: number } | null>(null), picture = useRef<HTMLDivElement>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => { if (e.button) return; tap.current = pts.current.size ? null : { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const p = pts.current.get(e.pointerId), b = e.currentTarget.getBoundingClientRect();
    if (loupe) lens.move(e.clientX - b.left, e.clientY - b.top);
    if (!p) return;
    const n = { x: e.clientX, y: e.clientY }, other = [...pts.current.entries()].find(([i]) => i !== e.pointerId)?.[1];
    pts.current.set(e.pointerId, n);
    if (other) {
      const a = Math.hypot(p.x - other.x, p.y - other.y), c = Math.hypot(n.x - other.x, n.y - other.y);
      if (a > 0) zoomAt(c / a, (n.x + other.x) / 2 - b.left, (n.y + other.y) / 2 - b.top);
      setView((v) => bound({ ...v, x: v.x + (n.x - p.x) / 2, y: v.y + (n.y - p.y) / 2 }));
    } else if (!loupe) setView((v) => (v.z > 1 ? bound({ ...v, x: v.x + n.x - p.x, y: v.y + n.y - p.y }) : v));
  };
  const up = (e: PointerEvent) => {
    pts.current.delete(e.pointerId);
    const a = tap.current, b = picture.current?.getBoundingClientRect();
    tap.current = null;
    if (e.type !== 'pointerup' || !focusing || !a || !b || !photo || Math.hypot(e.clientX - a.x, e.clientY - a.y) > 6) return;
    const u = (e.clientX - b.left) / b.width, v = (e.clientY - b.top) / b.height;
    if (u < 0 || v < 0 || u > 1 || v > 1) return;
    const s = useApp.getState(), [x, y] = toUpright(photo, s.recipe.frame, u, v);
    if (x !== s.recipe.lens.focusX || y !== s.recipe.lens.focusY) s.replace(setPath(setPath(s.recipe, 'lens.focusX', x), 'lens.focusY', y), 'lens.focus');
  };
  const spot = focusing && photo && recipe.lens.focusX >= 0 ? fromUpright(photo, recipe.frame, recipe.lens.focusX, recipe.lens.focusY) : null;
  const dbl = (e: React.MouseEvent<HTMLDivElement>) => { if (view.z > 1) return setView(FIT); const b = e.currentTarget.getBoundingClientRect(); zoomAt(Math.max(one, 2), e.clientX - b.left, e.clientY - b.top); };

  const lens = useLens({ frame, k, view, box, w, h, dpr });
  const showOrig = held || compare === 'split', seam = clamp(box.w / 2 + view.x + (split - 0.5) * w * view.z, 0, box.w);
  const pct = Math.round((view.z / one) * 100);
  return (
    <div className="viewer">
      <div ref={stage} className="stage" data-pan={view.z > 1} data-loupe={loupe} data-focus={focusing} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={dbl} role="img" aria-label={t(['照片预览', 'Photo preview'])}>
        <div ref={picture} className="picture" data-pixelated={view.z > one * 1.9} style={{ width: w, height: h, transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
          <canvas ref={main} />
          <canvas ref={sharp} className="sharp" hidden={!detail} style={detail && frame ? { left: `${(detail.x / frame.width) * 100}%`, top: `${(detail.y / frame.height) * 100}%`, width: `${(detail.w / frame.width) * 100}%`, height: `${(detail.h / frame.height) * 100}%` } : undefined} />
          {spot && spot.every((q) => q >= 0 && q <= 1) && <i key={`${spot[0]},${spot[1]}`} className="focus" style={{ left: `${spot[0] * 100}%`, top: `${spot[1] * 100}%`, scale: `${1 / view.z}` }} />}
          <canvas ref={orig} hidden={!showOrig || !original} style={held ? undefined : { clipPath: `inset(0 ${(1 - split) * 100}% 0 0)` }} />
        </div>
        {loupe && lens.node}
      </div>
      {compare === 'split' && !held && w > 0 && (
        <div className="seam" style={{ left: seam }} role="slider" tabIndex={0} aria-label={t(['对比分界', 'Compare divider'])} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(split * 100)}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { const b = stage.current!.getBoundingClientRect(); setSplit(clamp((e.clientX - b.left - box.w / 2 - view.x) / (w * view.z) + 0.5, 0, 1)); } }}
          onKeyDown={(e) => { const d = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0; if (d) { e.preventDefault(); setSplit(clamp(split + d, 0, 1)); } }}>
          <i /><span>{t(['原片', 'Before'])}</span><span>{t(['成片', 'After'])}</span>
        </div>
      )}
      {held && <div className="badge">{t(['原片', 'Original'])}</div>}
      {depth.state === 'busy' && recipe.lens.on && <div className="badge" role="status">{t(['正在分析画面远近', 'Working out distances'])}{depth.progress > 0 && depth.progress < 1 ? ` ${Math.round(depth.progress * 100)}%` : ''}</div>}
      {!depthView && <Histogram />}
      <div className="zoom">
        <button type="button" className="ib" aria-label={t(['缩小', 'Zoom out'])} onClick={() => zoomAt(1 / 1.4, box.w / 2, box.h / 2)}><Icon name="minus" size={15} /></button>
        <button type="button" className="zoom__pct" onClick={() => setView(view.z > 1 ? FIT : bound({ z: one, x: 0, y: 0 }))} title={t(['适应窗口 / 100%', 'Fit / 100%'])}>{pct}%</button>
        <button type="button" className="ib" aria-label={t(['放大', 'Zoom in'])} onClick={() => zoomAt(1.4, box.w / 2, box.h / 2)}><Icon name="plus" size={15} /></button>
      </div>
      <i className="working" data-on={rendering} />
    </div>
  );
}

/**
 * Loupe after Pin UI's Magnify (Copyright Rachit Thakur, MIT): the lens rides a spring behind the pointer
 * and leans with its speed. Here the glass shows real 1:1 pixels rendered for that spot.
 */
function useLens({ frame, k, view, box, w, h, dpr }: { frame?: { width: number; height: number }; k: number; view: View; box: { w: number; h: number }; w: number; h: number; dpr: number }) {
  const reduced = useReducedMotion(), t = useT();
  const tx = useMotionValue(0), ty = useMotionValue(0), spring = reduced ? { duration: 0 } : { stiffness: 260, damping: 28, mass: 0.9 }, x = useSpring(tx, spring), y = useSpring(ty, spring);
  const tilt = useTransform(() => (reduced ? 0 : clamp(x.getVelocity() / 140, -8, 8)));
  const glass = useRef<HTMLCanvasElement>(null), soft = useRef<HTMLCanvasElement>(null), have = useRef<{ x: number; y: number; w: number; h: number; key: unknown } | null>(null), busy = useRef(false), [ready, setReady] = useState(false);
  const recipe = useApp((s) => s.recipe), held = useApp((s) => s.held), on = useApp((s) => s.loupe), shown = useApp((s) => (s.held && s.original ? s.original : s.preview));
  // The enlarged preview fills the glass until the native-resolution pixels arrive.
  useLayoutEffect(() => { if (on) paint(soft.current, shown?.bitmap); }, [on, shown]);
  const live = useRef({ frame, k, view, box, w, h, dpr, recipe, held }); live.current = { frame, k, view, box, w, h, dpr, recipe, held };
  const mag = Math.max(1, Math.round(dpr)) / dpr; // one image pixel per whole number of device pixels
  const at = useCallback(() => { const l = live.current, s = l.k * l.view.z; return { x: (x.get() - l.box.w / 2 - l.view.x + (l.w * l.view.z) / 2) / s, y: (y.get() - l.box.h / 2 - l.view.y + (l.h * l.view.z) / 2) / s }; }, [x, y]);
  const sync = useCallback(async () => {
    const l = live.current, p = at(), c = have.current, r = LENS / mag / 2, key = JSON.stringify([l.recipe, l.held]);
    if (!l.frame || !l.k) return;
    if (soft.current) { const q = soft.current.style; q.width = `${l.frame.width * mag}px`; q.height = `${l.frame.height * mag}px`; q.transform = `translate(${LENS / 2 - p.x * mag}px, ${LENS / 2 - p.y * mag}px)`; }
    if (glass.current && c) glass.current.style.transform = `translate(${LENS / 2 - (p.x - c.x) * mag}px, ${LENS / 2 - (p.y - c.y) * mag}px)`;
    const covers = c && c.key === key && (p.x - r >= c.x || c.x === 0) && (p.y - r >= c.y || c.y === 0) && (p.x + r <= c.x + c.w || c.x + c.w >= l.frame.width) && (p.y + r <= c.y + c.h || c.y + c.h >= l.frame.height);
    if (covers || busy.current || p.x < 0 || p.y < 0 || p.x > l.frame.width || p.y > l.frame.height) return;
    busy.current = true;
    const size = Math.ceil(r * 2 + 320), rx = clamp(Math.round(p.x - size / 2), 0, Math.max(0, l.frame.width - size)), ry = clamp(Math.round(p.y - size / 2), 0, Math.max(0, l.frame.height - size));
    const rect = { x: rx, y: ry, w: Math.min(size, l.frame.width), h: Math.min(size, l.frame.height) };
    try {
      const b = await (l.held ? regionOriginal : region)(l.recipe, rect);
      paint(glass.current, b);
      if (glass.current) { glass.current.style.width = `${b.width * mag}px`; glass.current.style.height = `${b.height * mag}px`; }
      b.close(); have.current = { ...rect, key }; setReady(true);
    } catch { have.current = null; }
    busy.current = false;
    void sync();
  }, [at, mag]);
  useEffect(() => { if (!on) { have.current = null; setReady(false); return; } const a = x.on('change', () => void sync()), b = y.on('change', () => void sync()); return () => { a(); b(); }; }, [on, x, y, sync]);
  useEffect(() => { if (!on) return; tx.jump(live.current.box.w / 2); ty.jump(live.current.box.h / 2); x.jump(live.current.box.w / 2); y.jump(live.current.box.h / 2); }, [on, tx, ty, x, y]);
  useEffect(() => { if (on) { const i = setTimeout(() => void sync(), 0); return () => clearTimeout(i); } }, [on, recipe, held, view, sync]);
  return {
    move: (px: number, py: number) => { tx.set(px); ty.set(py); },
    node: (
      <motion.div className="lens" style={{ x, y, rotate: tilt }} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        <div className="lens__glass" data-ready={ready}><canvas ref={soft} /><canvas ref={glass} className="exact" /></div>
        <span className="lens__tag">{held ? t(['原片 1:1', 'Original 1:1']) : '1:1'}</span>
      </motion.div>
    ),
  };
}
