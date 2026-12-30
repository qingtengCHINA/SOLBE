// Serves dist/ with the same headers the hosting configs use.
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '../../dist');
const headers = JSON.parse(readFileSync(join(root, '../vercel.json'), 'utf8')).headers[0].headers;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };
export const serve = (port = 0) => new Promise((ok) => {
  const s = createServer((q, r) => {
    const p = join(root, normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/^[/\\]+$/, '/index.html'));
    for (const h of headers) r.setHeader(h.key, h.value);
    try { if (!p.startsWith(root) || !statSync(p).isFile()) throw 0; } catch { r.statusCode = 404; return r.end(); }
    r.setHeader('Content-Type', types[extname(p)] ?? 'application/octet-stream');
    createReadStream(p).pipe(r);
  }).listen(port, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}/`, close: () => s.close() }));
});
