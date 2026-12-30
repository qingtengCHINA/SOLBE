/** Runs the depth model in its own worker, which is created on first use and closed afterwards to give its memory back. */
import type { DepthMap } from '../render/lens';
import type { DepthReply, DepthRequest } from '../render/depth.worker';

const PATCH = 14, SHORT = 518, LONG = 924;
export const modelSize = (w: number, h: number) => {
  const k = Math.min(SHORT / Math.min(w, h), LONG / Math.max(w, h)), fit = (v: number) => Math.max(1, Math.round((v * k) / PATCH)) * PATCH;
  return { width: fit(w), height: fit(h) };
};
export async function estimateDepth(w: number, h: number, pixels: (width: number, height: number) => Promise<Float32Array>, progress: (p: number) => void): Promise<DepthMap> {
  const { width, height } = modelSize(w, h), guide = await pixels(width, height);
  const worker = new Worker(new URL('../render/depth.worker.ts', import.meta.url), { type: 'module' });
  try {
    const disparity = await new Promise<Float32Array>((ok, fail) => {
      worker.onmessage = ({ data }: MessageEvent<DepthReply>) => ('progress' in data ? progress(data.progress) : 'error' in data ? fail(new Error(data.error)) : ok(data.disparity));
      worker.onerror = (e) => fail(new Error(e.message || 'worker'));
      worker.postMessage({ base: new URL('./models/', document.baseURI).href, width, height, rgb: guide } satisfies DepthRequest);
    });
    return { width, height, disparity, guide };
  } finally { worker.terminate(); }
}
