// Usage: node tests/browser/run.mjs <page[?query]> [screenshot]. Serves the project with Vite and runs a page in Chromium.
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const [page = 'gpu', shot] = process.argv.slice(2);
const server = await createServer({ root: new URL('../..', import.meta.url).pathname, server: { port: 0 }, logLevel: 'error' });
await server.listen();
const port = server.httpServer.address().port, [name, query = ''] = page.split('?');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let code = 1;
try {
  const p = await browser.newPage({ viewport: { width: 1100, height: 1500 } });
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !m.text().includes('GPU stall')) console.log('[page]', m.text()); });
  p.on('pageerror', (e) => console.log('[error]', e.message));
  await p.goto(`http://localhost:${port}/tests/browser/${name}.html?${query}`);
  await p.waitForFunction('window.result', null, { timeout: 280000 });
  const r = await p.evaluate('window.result');
  console.log(r.log.join('\n'));
  if (shot) await p.screenshot({ path: shot, fullPage: true });
  code = r.ok ? 0 : 1;
} finally { await browser.close(); await server.close(); }
process.exit(code);
