/// <reference lib="webworker" />
/** Render worker: decoding, GPU work and encoding all happen here, off the interface thread. */
import { decodeFile } from '../codec/decode';
import { encodeImage } from '../codec/encode';
import { type Exif, summary } from '../codec/exif';
import { isLinear, sampleFormat } from '../codec/formats';
import type { Recipe } from '../engine/params';
import { Engine } from './engine';
import type { CallName, Calls, Request, Response } from './protocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;
let engine: Engine | null = null, exif: Exif | null = null, cancelled = false;
const need = () => { if (!engine) throw new Error('not-ready'); return engine; };
const post = (r: Response, transfer: Transferable[] = []) => scope.postMessage(r, transfer);

type Handler<N extends CallName> = (d: Calls[N]['in'], id: number) => Promise<Calls[N]['out']>;
const handlers: { [N in CallName]: Handler<N> } = {
  async init({ base }) {
    engine = new Engine(base);
    await engine.load();
    return { wideGamut: engine.wideGamut, precision: engine.gpu.full ? 32 : 16, maxTexture: engine.gpu.maxSize };
  },
  async open({ file, name }) {
    const d = await decodeFile(file, name), i = d.image, turned = i.orientation >= 5;
    const e = need();
    e.setSource(i); exif = d.exif; e.focal35 = summary(exif)?.focal35 ?? 0;
    return { name, size: file.size, width: turned ? i.height : i.width, height: turned ? i.width : i.height, kind: d.kind, bits: d.bits, profile: d.profile, raw: d.raw, notices: d.notices, exif: summary(d.exif) };
  },
  async close() { need().setSource(null); exif = null; return null; },
  async preview({ recipe, longEdge, thumb, depth }) { const e = need(); return { ...(await e.preview(recipe, longEdge, thumb, depth)), frame: e.frameSize(recipe) }; },
  async upright({ width, height }) { return need().upright(width, height); },
  async depth(map) { need().setDepth(map); return null; },
  async region({ recipe, rect }) { return need().region(recipe, rect); },
  async export({ recipe, options }, id) {
    cancelled = false;
    const r: Recipe = structuredClone(recipe);
    r.output.space = options.space;
    const img = await need().render(r, {
      format: sampleFormat(options), linear: isLinear(options), longEdge: options.longEdge ?? undefined, cancelled: () => cancelled,
      onProgress: (p) => post({ id, progress: p, stage: 'render' }),
    });
    post({ id, progress: 0, stage: 'encode' });
    const blob = await encodeImage(img, options, exif, (p) => post({ id, progress: p, stage: 'encode' }));
    if (cancelled) throw new Error('cancelled');
    return { blob, width: img.width, height: img.height };
  },
  async cancel() { cancelled = true; return null; },
};

// Calls share one GPU, so they run strictly in order; only `cancel` may overtake.
let tail: Promise<unknown> = Promise.resolve();
scope.onmessage = ({ data }: MessageEvent<Request>) => {
  const run = async () => {
    try {
      const out = await (handlers[data.name] as Handler<CallName>)(data.data as never, data.id);
      const bitmap = out instanceof ImageBitmap ? out : (out as { bitmap?: ImageBitmap } | null)?.bitmap;
      post({ id: data.id, ok: true, data: out }, bitmap ? [bitmap] : out instanceof Float32Array ? [out.buffer as ArrayBuffer] : []);
    } catch (e) { post({ id: data.id, ok: false, error: e instanceof RangeError ? 'memory' : e instanceof Error ? e.message : String(e) }); }
  };
  if (data.name === 'cancel') void run(); else tail = tail.then(run);
};
