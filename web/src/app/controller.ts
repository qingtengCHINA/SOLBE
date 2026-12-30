/** Connects the store to the render worker: newest-wins previews, idle thumbnails, 1:1 detail, export. */
import type { ExportOptions } from '../codec/formats';
import { format } from '../codec/formats';
import { type Recipe, baseRecipe } from '../engine/params';
import type { L } from '../i18n';
import { RenderClient } from '../render/client';
import type { Region } from '../render/pipeline';
import { estimateDepth } from './depth';
import { LOOKS } from './looks';
import { defaultsFor, lookRecipe, useApp } from './store';

export const client = new RenderClient();
const base = () => new URL('./', document.baseURI).href;
const DRAFT = 1024, BUCKETS = [1024, 1536, 2048, 2560];

export const ERRORS: Record<string, L> = {
  memory: ['内存不足。请缩小导出尺寸，或关闭其他标签页后重试。', 'Not enough memory. Export smaller, or close other tabs and try again.'],
  unsupported: ['无法读取这个文件，可能已损坏或格式不受支持。', 'This file could not be read. It may be damaged or unsupported.'],
  webgl2: ['浏览器不支持 WebGL2。请换用新版 Chrome、Edge、Safari 或 Firefox。', 'WebGL2 is not available. Use a current Chrome, Edge, Safari or Firefox.'],
  'float-targets': ['显卡不支持浮点渲染，无法运行胶片引擎。', 'This GPU cannot render to float textures, which the film engine needs.'],
  'context-lost': ['显卡连接中断，请刷新页面。', 'The GPU connection was lost. Reload the page.'],
  'webp-size': ['WebP 单边最大 16383 像素，请缩小尺寸或换用其他格式。', 'WebP is limited to 16383 px per side. Export smaller or use another format.'],
  depth: ['深度模型未能运行，暂时无法虚化。可在「镜头」里重试，或关闭镜头虚化后继续。', 'The depth model could not run, so lens blur is unavailable. Retry under Lens, or turn lens blur off to continue.'],
  cancelled: ['已取消', 'Cancelled'],
};
export const explain = (e: unknown): L => { const m = e instanceof Error ? e.message : String(e); return ERRORS[m] ?? [`出错了：${m}`, `Something went wrong: ${m}`]; };

export async function boot() {
  try {
    const get = (p: string) => fetch(new URL(`engine/${p}`, base())).then((r) => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); });
    const [stocks, filters] = await Promise.all([get('catalogue.json'), get('neutral_print_filters.json'), client.call('init', { base: base() })]);
    const film = stocks.find((s: { stock: string }) => s.stock === 'kodak_portra_400');
    useApp.setState({ stocks, filters, boot: 'ready', recipe: defaultsFor(baseRecipe(), film, filters) });
  } catch (e) { useApp.setState({ boot: 'failed', bootError: e instanceof Error ? e.message : String(e) }); }
}

let photoId = 0;
export async function openPhoto(file: File) {
  const s = useApp.getState();
  if (s.boot !== 'ready' || s.opening) return;
  useApp.setState({ opening: file.name });
  try {
    const photo = await client.call('open', { file, name: file.name });
    photoId++;
    for (const b of Object.values(useApp.getState().thumbs)) b.close();
    const keep = useApp.getState().recipe;
    useApp.setState({ photo, opening: null, preview: null, original: null, thumbs: {}, past: [], future: [], compare: 'off', depth: { state: 'none' }, depthView: false, recipe: { ...keep, lens: { ...keep.lens, focusX: -1, focusY: -1 }, frame: { aspect: 'original', rotate: 0, flip: false } } });
  } catch (e) {
    useApp.setState({ opening: null });
    // A failed decode leaves the previous picture in the engine untouched.
    s.say(explain(e), true);
  }
}
export function closePhoto() {
  photoId++;
  void client.call('close', null);
  useApp.setState({ photo: null, preview: null, original: null, thumbs: {}, past: [], future: [], compare: 'off', loupe: false, dialog: null, depth: { state: 'none' }, depthView: false });
}

/** Distance estimate for the open photo. Made once, the first time lens blur is on; export waits for it. */
let depthJob: { id: number; done: Promise<void> } | null = null;
export function ensureDepth(): Promise<void> {
  const { photo, depth } = useApp.getState(), id = photoId;
  if (!photo || depth.state === 'ready') return Promise.resolve();
  if (depthJob?.id === id && depth.state === 'busy') return depthJob.done;
  const report = (progress: number) => { if (id === photoId) useApp.setState({ depth: { state: 'busy', progress } }); };
  const work = async () => {
    try {
      report(0);
      const map = await estimateDepth(photo.width, photo.height, (width, height) => client.call('upright', { width, height }), report);
      if (id !== photoId) return;
      await client.call('depth', map);
      if (id !== photoId) return;
      useApp.setState({ depth: { state: 'ready' } });
      request();
    } catch (e) {
      if (id !== photoId) return;
      console.warn('depth', e);
      useApp.setState({ depth: { state: 'failed' } });
      throw new Error('depth');
    }
  };
  depthJob = { id, done: work() };
  return depthJob.done;
}
export const showsDepth = (s: ReturnType<typeof useApp.getState>) => s.depthView && s.tab === 'lens' && s.recipe.lens.on && s.depth.state === 'ready';

/** The picture as opened: same framing, no film, no adjustments. */
const originalRecipe = (r: Recipe): Recipe => ({ ...r, bypass: true, basic: baseRecipe().basic, lens: { ...r.lens, on: false } });
const originalKey = (r: Recipe) => JSON.stringify([photoId, r.frame, r.output.space]);

let viewLong = 1536, running = false, wanted = false, fullTimer = 0, idleTimer = 0, shownOriginal = '';
export function setViewSize(px: number) {
  const b = BUCKETS.find((x) => x >= px * 0.9) ?? BUCKETS.at(-1)!;
  if (b !== viewLong) { viewLong = b; request(); }
}
function request() { wanted = true; if (!running) void loop(); }
async function loop() {
  running = true;
  while (wanted) {
    wanted = false;
    const { recipe, photo, dragging, compare, held } = useApp.getState(), id = photoId;
    if (!photo) break;
    useApp.setState({ rendering: true });
    try {
      const draft = dragging && viewLong > DRAFT, p = await client.call('preview', { recipe, longEdge: draft ? DRAFT : viewLong, depth: showsDepth(useApp.getState()) });
      if (id !== photoId) { p.bitmap.close(); wanted = true; continue; }
      const old = useApp.getState().preview?.bitmap;
      useApp.setState({ preview: { ...p, draft } });
      if (old) setTimeout(() => old.close(), 1000);
      if (draft) { clearTimeout(fullTimer); fullTimer = window.setTimeout(request, 160); }
      if ((compare === 'split' || held) && !dragging) await needOriginal();
    } catch (e) { if (id === photoId) useApp.getState().say(explain(e), true); }
  }
  running = false;
  useApp.setState({ rendering: false });
  scheduleThumbs();
}
export async function needOriginal() {
  const { recipe, photo } = useApp.getState(), key = originalKey(recipe) + viewLong, id = photoId;
  if (!photo || shownOriginal === key) return;
  const p = await client.call('preview', { recipe: originalRecipe(recipe), longEdge: viewLong });
  if (id !== photoId) return p.bitmap.close();
  shownOriginal = key;
  useApp.setState({ original: { ...p, draft: false } });
}

/** Stock thumbnails of the user's own photo, made one at a time whenever nothing else is rendering. */
let thumbKey = '', done = new Set<string>();
function scheduleThumbs() {
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => void thumbLoop(), 350);
}
async function thumbLoop() {
  const s = useApp.getState();
  if (!s.photo || running) return;
  const key = JSON.stringify([photoId, s.recipe.frame, s.recipe.basic]);
  if (key !== thumbKey) { thumbKey = key; done = new Set(); }
  const filmRecipe = (film: string) => {
    const i = s.stocks.find((x) => x.stock === film), seed = baseRecipe(film || undefined, i?.targetPrint ?? undefined);
    seed.scanFilm = i?.type === 'positive'; seed.bypass = !film;
    return { ...defaultsFor(seed, i, s.filters), basic: s.recipe.basic, frame: s.recipe.frame };
  };
  const jobs: [string, () => Recipe][] = [['', () => filmRecipe('')], ...LOOKS.map((l) => [`look:${l.id}`, () => lookRecipe(s, l)] as [string, () => Recipe]), ...s.stocks.filter((x) => x.stage === 'filming').map((x) => [x.stock, () => filmRecipe(x.stock)] as [string, () => Recipe])];
  for (const [film, make] of jobs) {
    if (done.has(film)) continue;
    if (running || thumbKey !== key || !useApp.getState().photo) return; // resumes after the next preview
    const r = make();
    r.grain = { ...r.grain, active: false }; r.lutSteps = 17;
    try {
      const { bitmap } = await client.call('preview', { recipe: r, longEdge: 192, thumb: true });
      if (thumbKey !== key) return bitmap.close();
      done.add(film);
      useApp.setState((n) => ({ thumbs: { ...n.thumbs, [film]: bitmap } }));
    } catch { return; }
  }
}

export const region = (recipe: Recipe, rect: Region) => client.call('region', { recipe, rect });
export const regionOriginal = (recipe: Recipe, rect: Region) => client.call('region', { recipe: originalRecipe(recipe), rect });

export async function exportPhoto(options: ExportOptions, onProgress: (p: number, stage: 'render' | 'encode') => void) {
  const { recipe, photo } = useApp.getState();
  if (recipe.lens.on) await ensureDepth();
  const out = await client.call('export', { recipe, options }, onProgress);
  const stem = photo!.name.replace(/\.[^.]+$/, '') || 'photo', tag = recipe.bypass ? 'edit' : recipe.film.replace(/^(kodak|fujifilm)_/, '');
  return { ...out, name: `${stem}_${tag}.${format(options.format).ext}` };
}
export const cancelExport = () => void client.call('cancel', null);
export function download(blob: Blob, name: string) {
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

useApp.subscribe((s, p) => {
  if (s.photo && (s.recipe !== p.recipe || s.photo !== p.photo)) request();
  if (s.photo && s.recipe.lens.on && s.depth.state === 'none') void ensureDepth().catch((e) => s.say(explain(e), true));
  if (s.photo && showsDepth(s) !== showsDepth(p)) request();
  if (p.dragging && !s.dragging && s.preview?.draft) request();
  if ((s.compare === 'split' && p.compare !== 'split') || (s.held && !p.held)) void needOriginal();
});
if (import.meta.env.DEV) Object.assign(window, { solbe: useApp });
