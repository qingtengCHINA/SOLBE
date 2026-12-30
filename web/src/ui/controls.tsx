/** Input primitives: ruler slider, 2D pad, switch and segmented choice. */
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const decimals = (step: number) => Math.max(0, Math.min(3, Math.ceil(-Math.log10(step) - 1e-9)));
export const show = (v: number, step: number, signed?: boolean) => { const s = v.toFixed(decimals(step)); return signed && Number(s) > 0 ? `+${s}` : s.replace('-', '−'); };

export interface RulerProps { label: string; value: number; def: number; min: number; max: number; step: number; unit?: string; signed?: boolean; onChange: (v: number) => void; onDrag: (on: boolean) => void; resetHint: string }
/** Drag anywhere on the ticks to scrub relative to the current value; a plain click jumps there; double click resets. */
export function Ruler({ label, value, def, min, max, step, unit, signed, onChange, onDrag, resetHint }: RulerProps) {
  const ref = useRef<HTMLDivElement>(null), drag = useRef<{ x: number; v: number; moved: boolean; id: number } | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const snap = (v: number) => Number(clamp(Math.round(v / step) * step, min, max).toFixed(4)), f = (v: number) => clamp((v - min) / (max - min), 0, 1);
  const modified = Math.abs(value - def) > 1e-9;
  const down = (e: PointerEvent) => {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, v: value, moved: false, id: e.pointerId };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (!d.moved) { if (Math.abs(dx) < 3) return; d.moved = true; onDrag(true); }
    let v = d.v + (dx / ref.current!.clientWidth) * (max - min) * (e.shiftKey ? 0.1 : 1);
    // A light detent at the default makes it easy to return to.
    if (!e.shiftKey && Math.abs(f(v) - f(def)) < 0.012) v = def;
    onChange(v === def ? def : snap(v));
  };
  const up = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved) onDrag(false);
    else if (e.type === 'pointerup' && e.detail < 2) { const b = ref.current!.getBoundingClientRect(); onChange(snap(min + ((e.clientX - b.left) / b.width) * (max - min))); }
  };
  const key = (e: KeyboardEvent) => {
    const k = e.shiftKey ? 10 : 1, m: Record<string, number> = { ArrowRight: value + step * k, ArrowUp: value + step * k, ArrowLeft: value - step * k, ArrowDown: value - step * k, PageUp: value + step * 10, PageDown: value - step * 10, Home: min, End: max };
    if (e.key in m) { e.preventDefault(); onChange(snap(m[e.key])); }
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); onChange(def); }
  };
  const commit = () => { const v = Number.parseFloat((typing ?? '').replace('−', '-')); if (Number.isFinite(v)) onChange(snap(v)); setTyping(null); };
  const a = f(def), b = f(value);
  return (
    <div className="ruler" data-modified={modified}>
      <div className="ruler__head">
        <button type="button" className="ruler__label" tabIndex={-1} onDoubleClick={() => onChange(def)} title={resetHint}>{label}</button>
        {typing === null
          ? <button type="button" className="ruler__value" onClick={() => setTyping(show(value, step).replace('−', '-'))}>{show(value, step, signed)}{unit && <small>{unit}</small>}</button>
          : <input className="ruler__input" inputMode="decimal" aria-label={label} autoFocus value={typing} onFocus={(e) => e.target.select()} onChange={(e) => setTyping(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setTyping(null); e.stopPropagation(); }} />}
      </div>
      <div ref={ref} className="ruler__track" role="slider" tabIndex={0} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={`${show(value, step)} ${unit ?? ''}`}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} onDoubleClick={() => onChange(def)}>
        <i className="ruler__ticks" />
        <i className="ruler__fill" style={{ left: `${Math.min(a, b) * 100}%`, width: `${Math.abs(b - a) * 100}%` }} />
        <i className="ruler__def" style={{ left: `${a * 100}%` }} />
        <i className="ruler__needle" style={{ left: `${b * 100}%` }} />
      </div>
    </div>
  );
}

interface Axis { label: string; value: number; min: number; max: number; set: (v: number) => void }
/** Two related values on one surface. `cubic` gives fine control near the centre. */
export function Pad({ label, x, y, center, cubic, onDrag, onReset }: { label: string; x: Axis; y: Axis; center: number; cubic?: boolean; onDrag: (on: boolean) => void; onReset: () => void }) {
  const ref = useRef<HTMLDivElement>(null), on = useRef(false);
  const toU = (v: number, a: Axis) => { const u = v >= center ? (v - center) / (a.max - center) : (v - center) / (center - a.min); return cubic ? Math.cbrt(u) : u; };
  const fromU = (u0: number, a: Axis) => { let u = clamp(u0, -1, 1); if (Math.abs(u) < 0.03) u = 0; if (cubic) u **= 3; return Number((u >= 0 ? center + u * (a.max - center) : center + u * (center - a.min)).toFixed(cubic ? 1 : 2)); };
  const at = (e: PointerEvent) => { const b = ref.current!.getBoundingClientRect(); x.set(fromU(((e.clientX - b.left) / b.width) * 2 - 1, x)); y.set(fromU(1 - ((e.clientY - b.top) / b.height) * 2, y)); };
  const nudge = (e: KeyboardEvent) => {
    const s = e.shiftKey ? 0.1 : 0.03, k = e.key;
    if (k === 'ArrowLeft' || k === 'ArrowRight') x.set(fromU(toU(x.value, x) + (k === 'ArrowRight' ? s : -s) * (Math.abs(toU(x.value, x)) < 0.001 ? 1.4 : 1), x));
    else if (k === 'ArrowUp' || k === 'ArrowDown') y.set(fromU(toU(y.value, y) + (k === 'ArrowUp' ? s : -s) * (Math.abs(toU(y.value, y)) < 0.001 ? 1.4 : 1), y));
    else if (k === 'Backspace' || k === 'Delete') onReset(); else return;
    e.preventDefault();
  };
  const px = (toU(x.value, x) + 1) * 50, py = (1 - toU(y.value, y)) * 50, d = cubic ? 1 : 2;
  return (
    <div className="pad" data-modified={x.value !== center || y.value !== center}>
      <div className="ruler__head"><span className="ruler__label">{label}</span><span className="pad__values">{x.label} <b>{x.value.toFixed(d)}</b> · {y.label} <b>{y.value.toFixed(d)}</b></span></div>
      <div ref={ref} className="pad__field" data-tone={cubic ? 'filter' : undefined} role="group" tabIndex={0} aria-label={`${label}: ${x.label} ${x.value.toFixed(d)}, ${y.label} ${y.value.toFixed(d)}`} onKeyDown={nudge} onDoubleClick={onReset}
        onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); on.current = true; onDrag(true); at(e); }}
        onPointerMove={(e) => on.current && at(e)} onPointerUp={() => { on.current = false; onDrag(false); }} onPointerCancel={() => { on.current = false; onDrag(false); }}>
        <i className="pad__x" style={{ left: `${px}%` }} /><i className="pad__y" style={{ top: `${py}%` }} /><i className="pad__dot" style={{ left: `${px}%`, top: `${py}%` }} />
      </div>
    </div>
  );
}

export function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" onClick={() => onChange(!on)}><i /></button>;
}
export function Segmented<V extends string | number>({ label, value, options, onChange }: { label: string; value: V; options: [V, string][]; onChange: (v: V) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}
export function Select<V extends string | number>({ label, value, options, onChange }: { label: string; value: V; options: [V, string][]; onChange: (v: V) => void }) {
  return (
    <span className="select">
      <select aria-label={label} value={value} onChange={(e) => onChange(options.find(([v]) => String(v) === e.target.value)![0])}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <Icon name="chevron" size={14} />
    </span>
  );
}

/** Modal sheet on the native dialog element: focus trapping and Escape come from the browser. */
export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} className="sheet" data-wide={wide} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onPointerDown={(e) => e.target === ref.current && onClose()}>
      <div className="sheet__in">
        <header className="sheet__head"><h2>{title}</h2><button type="button" className="ib" aria-label="×" onClick={onClose}><Icon name="close" /></button></header>
        {children}
      </div>
    </dialog>
  );
}
