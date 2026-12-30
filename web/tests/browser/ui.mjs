// End-to-end check of the built site: node tests/browser/ui.mjs [edit|export|import|lens|mobile]   (default: all, in parallel)
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const site = await serve();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function open(options = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN', ...options })).newPage(), problems = [];
  page.setDefaultTimeout(30000);
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('request', (r) => !r.url().startsWith(site.url) && !/^(blob|data):/.test(r.url()) && problems.push(`external request ${r.url()}`));
  await page.goto(site.url);
  await page.waitForSelector('.pdz__card[aria-busy="false"]');
  await page.click('.hero__drop .tb');
  await page.waitForFunction(() => document.querySelector('.picture canvas')?.width > 400);
  const settle = async () => { await page.waitForTimeout(250); await page.waitForFunction(() => document.querySelector('.working')?.dataset.on === 'false'); };
  const mean = () => page.evaluate(() => { const c = document.querySelector('.picture canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + 2 * d[i + 1] + 3 * d[i + 2]; return s / d.length; });
  await settle();
  return { page, problems, settle, mean };
}
const parts = {
  async edit() {
    const { page, problems, settle, mean } = await open(), start = await mean();
    await page.focus('[role=slider][aria-label="胶片曝光"]'); await page.keyboard.press('Shift+ArrowRight'); await settle();
    assert.notEqual(await mean(), start, 'slider changes the picture');
    await page.keyboard.press('Control+z'); await settle();
    assert.equal(await mean(), start, 'undo restores it');
    await page.click('.card:has-text("浓郁风光")'); await settle();
    assert.notEqual(await mean(), start, 'a look changes the picture');
    await page.click('.foot a[href="#/open-source"]');
    await page.waitForSelector('h1:has-text("开源说明")');
    assert.equal(await page.getAttribute('.legal .foot__who a', 'href'), 'https://www.qingtengstudio.com');
    for (const u of new Set(await page.$$eval('.legal a[href^="./"]', (a) => a.map((x) => x.href)))) assert.ok((await page.request.get(u)).ok(), u);
    assert.deepEqual(problems, []);
  },
  async export() {
    const { page, problems } = await open();
    await page.click('.top .btn');
    await page.selectOption('.export__opts select >> nth=1', '1080');
    for (const [name, ext] of [['TIFF', 'tif'], ['PNG', 'png'], ['JPEG', 'jpg'], ['WebP', 'webp'], ['AVIF', 'avif'], ['JPEG XL', 'jxl'], ['OpenEXR', 'exr'], ['BMP', 'bmp']]) {
      await page.locator('.psel__row', { hasText: new RegExp(`^${name}$`) }).click();
      const got = page.waitForEvent('download');
      await page.click('.export__go .btn');
      assert.ok((await got).suggestedFilename().endsWith(`.${ext}`), name);
    }
    assert.deepEqual(problems, []);
  },
  async lens() {
    const { page, problems, settle, mean } = await open(), start = await mean();
    page.setDefaultTimeout(120000);
    await page.click('[role=tab]:has-text("镜头")');
    await page.click('[role=switch][aria-label="镜头虚化"]');
    await page.waitForSelector('button:has-text("查看景深")'); await settle();
    const auto = await mean();
    assert.notEqual(auto, start, 'lens blur changes the picture');
    const b = await page.locator('.picture').boundingBox();
    await page.mouse.click(b.x + b.width * 0.2, b.y + b.height * 0.15); await settle();
    assert.equal(await page.locator('.focus').count(), 1, 'focus mark');
    assert.notEqual(await mean(), auto, 'tapping moves the focus');
    await page.click('button:has-text("自动对焦")'); await settle();
    assert.equal(await mean(), auto, 'auto focus restores it');
    assert.deepEqual(problems, []);
  },
  /** Every sample kind opens under the production security headers. The files come from tests/make_samples.py. */
  async import() {
    const { page, problems, settle } = await open(), dir = fileURLToPath(new URL('./samples/', import.meta.url)), files = existsSync(dir) ? readdirSync(dir).filter((f) => !f.endsWith('.json')) : [];
    assert.ok(files.length, 'run tests/make_samples.py first');
    for (const f of files) {
      await page.setInputFiles('.editor input[type=file]', dir + f);
      await page.waitForFunction((n) => document.querySelector('.top__file b')?.textContent === n || document.querySelector('.toast[data-bad=true]'), f);
      assert.equal(await page.locator('.toast[data-bad=true]').count(), 0, f); await settle();
    }
    assert.deepEqual(problems, []);
  },
  async mobile() {
    const { defaultBrowserType: _, ...phone } = devices['iPhone 14'], { page, problems } = await open({ ...phone, locale: 'zh-CN' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'no sideways scroll');
    assert.ok(await page.isVisible('.foot a[href="https://www.qingtengstudio.com"]'));
    assert.deepEqual(problems, []);
  },
};
const names = process.argv[2] ? [process.argv[2]] : Object.keys(parts);
const results = await Promise.allSettled(names.map((n) => parts[n]()));
results.forEach((r, i) => console.log(names[i], r.status === 'fulfilled' ? 'ok' : `FAILED ${r.reason.message}`));
await browser.close(); site.close();
process.exitCode = results.some((r) => r.status === 'rejected') ? 1 : 0;
