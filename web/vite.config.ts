import react from '@vitejs/plugin-react';
import { defaultClientConditions } from 'vite';
import { librawCSP } from './scripts/libraw-csp';
import { defineConfig } from 'vitest/config';

// Only the site's own files may load; WebAssembly codecs need 'wasm-unsafe-eval'. public/_headers and vercel.json repeat this as headers.
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'none'";

export default defineConfig({
  base: './',
  plugins: [react(), librawCSP(), { name: 'csp', apply: 'build', transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }] }],
  // The depth runtime loads its WebAssembly from public/models instead of a second bundled copy.
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  worker: { format: 'es', plugins: () => [librawCSP()] },
  optimizeDeps: { exclude: ['@jsquash/avif', '@jsquash/jpeg', '@jsquash/jxl', '@jsquash/webp', 'libraw-wasm'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60000 },
});
