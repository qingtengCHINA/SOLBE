/** Main-thread handle to the render worker. */
import type { CallName, Calls, Response } from './protocol';

interface Pending { resolve: (v: never) => void; reject: (e: Error) => void; progress?: (p: number, stage: 'render' | 'encode') => void }
export class RenderClient {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private pending = new Map<number, Pending>();
  private next = 1;
  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Response>) => {
      const p = this.pending.get(data.id);
      if (!p) return;
      if ('progress' in data) return p.progress?.(data.progress, data.stage);
      this.pending.delete(data.id);
      if (data.ok) p.resolve(data.data as never); else p.reject(new Error(data.error));
    };
    this.worker.onerror = (e) => { for (const p of this.pending.values()) p.reject(new Error(e.message || 'worker')); this.pending.clear(); };
  }
  call<N extends CallName>(name: N, data: Calls[N]['in'], progress?: Pending['progress']): Promise<Calls[N]['out']> {
    const id = this.next++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject, progress }); this.worker.postMessage({ id, name, data }); });
  }
}
