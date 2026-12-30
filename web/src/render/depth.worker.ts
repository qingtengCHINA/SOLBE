/// <reference lib="webworker" />
/** Relative depth from one picture: Depth Anything V2 Small on WebAssembly. Model and runtime come from this site, and the picture stays in this worker. */
import * as ort from 'onnxruntime-web/wasm';

export interface DepthRequest { base: string; width: number; height: number; /** linear ProPhoto RGB */ rgb: Float32Array }
export type DepthReply = { progress: number } | { error: string } | { disparity: Float32Array };
const scope = self as unknown as DedicatedWorkerGlobalScope, post = (r: DepthReply, t: Transferable[] = []) => scope.postMessage(r, t);

async function download(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`model: ${r.status}`);
  const total = Number(r.headers.get('content-length')) || 19_126_267, parts: Uint8Array[] = [];
  let n = 0;
  for (const reader = r.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.length; post({ progress: Math.min(0.99, n / total) });
  }
  const out = new Uint8Array(n);
  n = 0;
  for (const p of parts) { out.set(p, n); n += p.length; }
  return out;
}
const encode = (v: number) => (v <= 0.0031308 ? 12.92 * Math.max(v, 0) : 1.055 * Math.min(v, 1) ** (1 / 2.4) - 0.055);
/** Linear ProPhoto RGB (D50) to normalised sRGB planes. */
export function planes(rgb: Float32Array): Float32Array {
  const n = rgb.length / 3, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    out[i] = (encode(2.0341926 * r - 0.727420 * g - 0.3067655 * b) - 0.485) / 0.229;
    out[n + i] = (encode(-0.2288108 * r + 1.2317292 * g - 0.0029216 * b) - 0.456) / 0.224;
    out[2 * n + i] = (encode(-0.0085649 * r - 0.1532726 * g + 1.1618390 * b) - 0.406) / 0.225;
  }
  return out;
}
/** Scales the model's open-ended output to 0–1, ignoring the outermost half per cent at either end. */
export function normalise(d: Float32Array): Float32Array {
  const s = Float32Array.from(d).sort(), lo = s[Math.floor(s.length * 0.005)], hi = s[Math.floor(s.length * 0.995)], k = hi > lo ? 1 / (hi - lo) : 0;
  return d.map((v) => Math.min(1, Math.max(0, (v - lo) * k)));
}

scope.onmessage = async ({ data: q }: MessageEvent<DepthRequest>) => {
  try {
    const w = ort.env.wasm;
    w.wasmPaths = { mjs: `${q.base}ort-wasm-simd-threaded.js`, wasm: `${q.base}ort-wasm-simd-threaded.wasm` };
    w.numThreads = scope.crossOriginIsolated ? Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
    const model = await download(`${q.base}depth-anything-v2-small-q4f16.onnx`);
    post({ progress: 1 });
    const s = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', planes(q.rgb), [1, 3, q.height, q.width]) }), d = out[s.outputNames[0]].data as Float32Array;
    if (d.length !== q.width * q.height) throw new Error(`depth size ${d.length}`);
    const disparity = normalise(d);
    post({ disparity }, [disparity.buffer as ArrayBuffer]);
  } catch (e) { post({ error: e instanceof Error ? e.message : String(e) }); }
};
