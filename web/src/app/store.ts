/** Application state: photo, recipe with undo history, and interface settings. */
import { create } from 'zustand';
import type { ExportOptions } from '../codec/formats';
import { defaultExport } from '../codec/formats';
import type { NeutralFilterDatabase, ProfileInfo } from '../engine/data';
import { type Recipe, applyNeutralFilters, applyStockSpecifics, baseRecipe } from '../engine/params';
import { applyScannerDefaults, bypassScanner } from '../engine/scanner';
import type { L } from '../i18n';
import type { PhotoInfo } from '../render/protocol';
import { type Look } from './looks';
import { type Level, type Tab, getPath, sanitize, setPath } from './schema';

export interface Stock extends ProfileInfo { trace: (number | null)[][] }
export interface Preset { id: string; name: string; recipe: Recipe }
export interface Preview { bitmap: ImageBitmap; bins: Uint32Array; frame: { width: number; height: number }; draft: boolean }
export type DepthState = { state: 'none' | 'ready' | 'failed' } | { state: 'busy'; progress: number };
export type Dialog = 'export' | 'info' | 'keys' | null;

const load = <T>(key: string, fallback: T): T => { try { const v = localStorage.getItem(`solbe.${key}`); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; } };
export const save = (key: string, v: unknown) => { try { localStorage.setItem(`solbe.${key}`, JSON.stringify(v)); } catch { /* storage may be unavailable */ } };

interface State {
  boot: 'loading' | 'ready' | 'failed'; bootError: string;
  stocks: Stock[]; filters: NeutralFilterDatabase;
  photo: PhotoInfo | null; opening: string | null;
  recipe: Recipe; past: Recipe[]; future: Recipe[]; gesture: { key: string; at: number } | null; dragging: boolean;
  preview: Preview | null; original: Preview | null; thumbs: Record<string, ImageBitmap>; rendering: boolean;
  tab: Tab; level: Level; compare: 'off' | 'split'; held: boolean; loupe: boolean; dialog: Dialog;
  depth: DepthState; /** Shows distance colours instead of the picture. */ depthView: boolean;
  presets: Preset[]; exportOptions: ExportOptions; toast: { id: number; text: L; bad?: boolean } | null;
  edit: (path: string, value: unknown) => void;
  replace: (r: Recipe, key?: string) => void;
  undo: () => void; redo: () => void;
  chooseFilm: (stock: string | null) => void; choosePaper: (stock: string) => void; setScan: (on: boolean) => void; applyLook: (l: Look) => void;
  resetPaths: (paths: string[]) => void; resetAll: () => void;
  savePreset: (name: string) => void; removePreset: (id: string) => void; importRecipe: (json: unknown) => boolean;
  say: (text: L, bad?: boolean) => void;
}

const info = (s: State, stock: string) => s.stocks.find((x) => x.stock === stock)!;
/** What the panel resets to: the engine defaults for this film, paper, light source and output path. */
export function defaultsFor(r: Recipe, film: ProfileInfo | undefined, filters: NeutralFilterDatabase): Recipe {
  const d = baseRecipe(r.film, r.print);
  d.scanFilm = r.scanFilm; d.bypass = r.bypass; d.enlarger.illuminant = r.enlarger.illuminant; d.output.space = r.output.space;
  if (film) applyStockSpecifics(d, film, filters);
  return d.scanFilm ? applyScannerDefaults(d, r.scanner.model) : bypassScanner(d);
}
/** Switches film while keeping the user's other edits. */
function withFilm(s: State, r0: Recipe, stock: string, scan?: boolean): Recipe {
  const r = structuredClone(r0), next = info(s, stock), was = info(s, r.film);
  r.bypass = false; r.film = stock;
  const wantScan = scan ?? (next.type !== was.type ? next.type === 'positive' : next.type === 'positive' || r.scanFilm);
  if (next.type === 'negative' && next.targetPrint) r.print = next.targetPrint;
  if (wantScan !== r.scanFilm) { r.scanFilm = wantScan; if (wantScan) applyScannerDefaults(r, r.scanner.model); else bypassScanner(r); }
  return applyStockSpecifics(r, next, s.filters);
}

/** A look keeps the photo's own basic edits and framing. */
export function lookRecipe(s: State, l: Look): Recipe {
  const b = baseRecipe();
  b.basic = s.recipe.basic; b.frame = s.recipe.frame; b.lens = s.recipe.lens; b.output = s.recipe.output; b.scanner.model = l.model ?? 'hs1800';
  let r = withFilm(s, b, l.film, !!l.scan);
  if (l.print) r = applyNeutralFilters({ ...r, print: l.print }, s.filters);
  if (l.scan) applyScannerDefaults(r, r.scanner.model);
  for (const [p, v] of Object.entries(l.set ?? {})) r = setPath(r, p, v);
  return r;
}

let toastId = 0;
export const useApp = create<State>((set, get) => ({
  boot: 'loading', bootError: '', stocks: [], filters: {}, photo: null, opening: null,
  recipe: baseRecipe(), past: [], future: [], gesture: null, dragging: false,
  preview: null, original: null, thumbs: {}, rendering: false,
  tab: 'film', level: load<Level>('level', 0), compare: 'off', held: false, loupe: false, dialog: null, depth: { state: 'none' }, depthView: false,
  presets: load<Preset[]>('presets', []).filter((p) => p?.id && p?.recipe), exportOptions: { ...defaultExport('tiff'), ...load<Partial<ExportOptions>>('export', {}), longEdge: null }, toast: null,

  replace: (recipe, id = '') => set((s) => {
    const key = s.dragging ? 'drag' : id, now = Date.now(), same = !!key && s.gesture?.key === key && (s.dragging || now - s.gesture.at < 700);
    return { recipe, past: same ? s.past : [...s.past.slice(-99), s.recipe], future: [], gesture: { key, at: now } };
  }),
  edit: (path, value) => {
    const s = get();
    if (Object.is(getPath(s.recipe, path), value)) return;
    let r = setPath(s.recipe, path, value);
    if (path === 'enlarger.illuminant' || path === 'enlarger.databaseFilters') r = applyNeutralFilters(structuredClone(r), s.filters);
    if (path === 'scanner.model' && r.scanFilm) r = applyScannerDefaults(structuredClone(r), r.scanner.model);
    s.replace(r, path);
  },
  undo: () => set((s) => (s.past.length ? { recipe: s.past.at(-1)!, past: s.past.slice(0, -1), future: [s.recipe, ...s.future], gesture: null } : s)),
  redo: () => set((s) => (s.future.length ? { recipe: s.future[0], past: [...s.past, s.recipe], future: s.future.slice(1), gesture: null } : s)),
  chooseFilm: (stock) => { const s = get(); s.replace(stock ? withFilm(s, s.recipe, stock) : { ...s.recipe, bypass: true }, 'film'); },
  choosePaper: (print) => { const s = get(); s.replace(applyNeutralFilters({ ...structuredClone(s.recipe), print }, s.filters)); },
  setScan: (on) => { const s = get(), r = structuredClone(s.recipe); r.scanFilm = on; s.replace(on ? applyScannerDefaults(r, r.scanner.model) : bypassScanner(r)); },
  applyLook: (l) => { const s = get(); s.replace(lookRecipe(s, l), 'film'); },
  resetPaths: (paths) => { const s = get(), d = defaultsFor(s.recipe, info(s, s.recipe.film), s.filters); s.replace(paths.reduce((r, p) => setPath(r, p, getPath(d, p)), s.recipe)); },
  resetAll: () => { const s = get(); s.replace(defaultsFor(s.recipe, info(s, s.recipe.film), s.filters)); },
  savePreset: (name) => set((s) => { const presets = [{ id: crypto.randomUUID(), name: name.slice(0, 40), recipe: s.recipe }, ...s.presets].slice(0, 100); save('presets', presets); return { presets }; }),
  removePreset: (id) => set((s) => { const presets = s.presets.filter((p) => p.id !== id); save('presets', presets); return { presets }; }),
  importRecipe: (json) => {
    const s = get(), j = json as Partial<Recipe> | null, ok = (stock: unknown, stage: string) => s.stocks.some((x) => x.stock === stock && x.stage === stage);
    if (!j || j.version !== 1 || !ok(j.film, 'filming') || !ok(j.print, 'printing')) return false;
    const r = sanitize(baseRecipe(j.film, j.print), j);
    r.film = j.film!; r.print = j.print!; r.version = 1;
    // A focus point belongs to the picture it was set on.
    r.lens.focusX = s.recipe.lens.focusX; r.lens.focusY = s.recipe.lens.focusY;
    s.replace(r);
    return true;
  },
  say: (text, bad) => set({ toast: { id: ++toastId, text, bad } }),
}));
export const useFilm = () => useApp((s) => s.stocks.find((x) => x.stock === s.recipe.film));
