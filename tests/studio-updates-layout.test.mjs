// Measures real pages in headless Chrome. An unbroken summary or detail at its maximum
// length must wrap, not push the page sideways.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { build, update } from './support/update-builds.mjs';

const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .find((path) => path && existsSync(path));
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png' };
const WIDTHS = [320, 390, 768, 1280];

// Loads every page, width and theme in frames, then writes the results into the page.
const harness = `<!doctype html><body><script type="module">
const results = [];
for (const theme of ['light', 'dark']) {
  localStorage.setItem('bss-theme', theme);
  for (const page of ['/', '/updates/']) for (const width of ${JSON.stringify(WIDTHS)}) {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'border:0;height:900px;width:' + width + 'px';
    await new Promise((done) => { frame.onload = done; frame.src = page; document.body.append(frame); });
    const root = frame.contentDocument.documentElement;
    results.push({ theme: root.dataset.theme, page, width, seen: frame.contentWindow.innerWidth, content: root.scrollWidth, updates: frame.contentDocument.querySelectorAll('.whats-new li, .updates-archive article').length });
    frame.remove();
  }
}
document.body.innerHTML = '<pre id="results">' + JSON.stringify(results) + '</pre>';
</script>`;

test('the longest unbroken text fits every width in both themes', { skip: !chrome && !process.env.CI && 'Chrome is not installed' }, async () => {
  assert.ok(chrome, 'CI must have Chrome for this test');
  const long = (length) => 'W'.repeat(length);
  const { folder, ok, log } = await build({
    '2026-01-04-long.md': update({ title: long(90), date: '2026-01-04', summary: long(320), extra: `projects: [studio-home-lab]\ndetail: ${long(2000)}\n` }),
    '2026-01-03-url.md': update({ title: 'Link', date: '2026-01-03', summary: `https://example.com/${'a/'.repeat(140)}` }),
    '2026-01-02-normal.md': update({ title: 'Normal', date: '2026-01-02' }),
  });
  assert.ok(ok, log);
  const server = createServer(async ({ url }, response) => {
    if (url === '/harness') return response.setHeader('Content-Type', 'text/html').end(harness);
    const path = join(folder, 'dist', normalize(new URL(url, 'http://localhost').pathname));
    const file = extname(path) ? path : join(path, 'index.html');
    try {
      const body = await readFile(file);
      response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream').end(body);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const profile = await mkdtemp(join(tmpdir(), 'layout-chrome-'));
  try {
    const { stdout } = await promisify(execFile)(chrome, [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--no-proxy-server', '--window-size=1400,1000', `--user-data-dir=${profile}`,
      '--virtual-time-budget=60000', '--dump-dom', `http://127.0.0.1:${server.address().port}/harness`,
    ], { maxBuffer: 1 << 26, timeout: 90000 });
    const results = JSON.parse(stdout.match(/<pre id="results">([\s\S]*?)<\/pre>/)[1]);
    assert.equal(results.length, 2 * 2 * WIDTHS.length);
    assert.deepEqual([...new Set(results.map(({ theme }) => theme))], ['light', 'dark']);
    for (const result of results) {
      assert.equal(result.seen, result.width, JSON.stringify(result));
      assert.equal(result.updates, 3, JSON.stringify(result));
      assert.ok(result.content <= result.width, `sideways scrolling: ${JSON.stringify(result)}`);
    }
  } finally {
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
