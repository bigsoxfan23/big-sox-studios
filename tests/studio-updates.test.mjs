import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkUpdateText, isCalendarDate, isUpdateFilename, studioToday } from '../src/lib/update-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

// Checks that hold for any valid set of entries, including none.
async function checkSite(folder) {
  const read = (path) => readFile(join(folder, 'dist', path), 'utf8');
  const files = (await readdir(join(folder, 'src/content/updates'))).filter((name) => name.endsWith('.md'));
  const home = await read('index.html');
  const archive = await read('updates/index.html');
  const homeIds = [...home.matchAll(/href="\/updates\/#([^"]+)"/g)].map(([, id]) => id);
  const ids = [...archive.matchAll(/<article id="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual([...ids].sort(), files.map((name) => name.slice(0, -3)).sort(), 'every file appears exactly once');
  const dates = [...archive.matchAll(/<time datetime="([^"]+)"/g)].map(([, date]) => date);
  assert.equal(dates.length, files.length);
  assert.deepEqual(dates, [...dates].sort().reverse(), 'newest first');
  assert.deepEqual(homeIds, ids.slice(0, 3), 'the homepage shows the latest three');
  const order = ['gateway-grid', 'whats-new-title', 'newsletter-band'].map((name) => home.indexOf(name));
  if (files.length) assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2], 'section order');
  else {
    assert.equal(order[1], -1, 'the section is hidden');
    assert.match(archive, /Nothing to report yet/);
  }
  for (const [, href] of archive.matchAll(/href="(\/projects\/[^/"]+\/)"/g)) await read(`${href.slice(1)}index.html`);
  return { home, archive, ids };
}

test('the built site lists the real updates correctly', async () => {
  await checkSite(root);
});

test('only real calendar days are accepted', () => {
  for (const good of ['2026-01-31', '2028-02-29']) assert.ok(isCalendarDate(good), good);
  for (const bad of ['2026-02-30', '2026-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '0000-01-01', '2026-1-5', '20260105', '0', '']) {
    assert.ok(!isCalendarDate(bad), bad);
  }
});

const entry = (date = 'date: 2026-01-31', body = '') => `---\ntitle: "T"\n${date}\nstatus: Planned\nsummary: "S"\n---\n${body}`;

test('the raw date line must be one plain day', () => {
  for (const good of ['date: 2026-01-31', 'date: "2026-01-31"', "date: '2026-01-31'"]) {
    assert.deepEqual(checkUpdateText(entry(good), '2026-12-23'), [], good);
  }
  for (const bad of [
    'date: 2026-02-30', 'date: "2026-02-30"', 'date: 0', 'date: 20260131', 'date: 1767225600000', 'date: 2026-01-31T23:00:00-06:00',
    'date: 2026-01-31 10:00', 'date: Jan 31 2026', 'date:', 'date: null', 'date: >-\n  2026-01-31', '"date": 2026-01-31',
    'date: 2026-01-31\ndate: 2026-01-30', 'date: &x 2026-01-31', 'date: !!str 2026-01-31', 'day: 2026-01-31', 'date: 2026-01-31 # note',
  ]) assert.match(checkUpdateText(entry(bad), '2026-12-23').join(), /one real calendar day/, bad);
  assert.match(checkUpdateText(entry('date: 2026-12-24'), '2026-12-23').join(), /future/);
  assert.match(checkUpdateText(entry(undefined, 'Hello'), '2026-12-23').join(), /below the frontmatter/);
});

test("today follows the studio's time zone, not the server's", () => {
  assert.equal(studioToday(new Date('2026-12-24T05:59:00Z')), '2026-12-23');
  assert.equal(studioToday(new Date('2026-12-24T06:00:00Z')), '2026-12-24');
  assert.equal(studioToday(new Date('2026-07-01T04:59:00Z')), '2026-06-30');
});

test('filenames that could collide or hide are refused', () => {
  for (const good of ['2026-01-31-a.md', '2026-01-31-version-2-0-is-out.md']) assert.ok(isUpdateFilename(good), good);
  for (const bad of ['2026-01-31-A.md', '2026-01-31-a b.md', '2026-01-31-a--b.md', '2026-01-31-a.b.md', '2026-01-31-é.md', '2026-02-30-a.md', 'a.md', '2026-01-31-a.mdx', '2026-01-31-.md']) {
    assert.ok(!isUpdateFilename(bad), bad);
  }
});

// Real builds of a copy of the site, each with its own set of updates.
const copies = [];
after(() => Promise.all(copies.map((folder) => rm(folder, { recursive: true, force: true }))));
async function build(updates) {
  const folder = await mkdtemp(join(tmpdir(), 'studio-updates-'));
  copies.push(folder);
  for (const item of ['src', 'public', 'membership', 'astro.config.mjs', 'package.json', 'tsconfig.json']) await cp(join(root, item), join(folder, item), { recursive: true });
  await symlink(join(root, 'node_modules'), join(folder, 'node_modules'), 'dir');
  const target = join(folder, 'src/content/updates');
  await rm(target, { recursive: true });
  await mkdir(target);
  for (const [name, text] of Object.entries(updates)) {
    await mkdir(join(target, name, '..'), { recursive: true });
    await writeFile(join(target, name), text);
  }
  const result = await promisify(execFile)(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: folder, env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }, maxBuffer: 1 << 26,
  }).then(({ stdout, stderr }) => ({ ok: true, log: stdout + stderr }), ({ stdout, stderr }) => ({ ok: false, log: stdout + stderr }));
  return { folder, ...result };
}
const update = ({ title = 'An update', date = '2026-01-31', status = 'Completed', extra = '' } = {}) =>
  `---\ntitle: ${JSON.stringify(title)}\ndate: ${date}\nstatus: ${status}\nsummary: "Synthetic."\n${extra}---\n`;

test('a site with no updates builds and hides the homepage section', async () => {
  const { folder, ok, log } = await build({ '.gitkeep': '' });
  assert.ok(ok, log);
  await checkSite(folder);
});

test('more than three updates, optional fields and unsafe markup all render safely', async () => {
  const markup = '<script>alert(1)</script> <img src=https://example.invalid/x.png onerror=alert(2)> [go](javascript:alert(3))';
  const { folder, ok, log } = await build({
    '2026-01-01-one.md': update({ title: 'One', date: '2026-01-01' }),
    '2026-01-02-two.md': update({ title: 'Two', date: '"2026-01-02"', extra: 'projects: []\n' }),
    '2026-01-03-three.md': update({ title: 'Three', date: '2026-01-03', extra: 'projects:\ndetail:\n' }),
    '2026-01-04-four.md': update({ title: `Four ${'<b>x</b>'}`, date: '2026-01-04', extra: `projects: [studio-home-lab, studio-home-lab]\ndetail: ${JSON.stringify(`First.\n\n${markup}`)}\n` }),
    '2026-01-04-version-2-0.md': update({ title: 'Five', date: '2026-01-04' }),
  });
  assert.ok(ok, log);
  const { home, archive, ids } = await checkSite(folder);
  assert.equal(ids.length, 5);
  const main = archive.match(/<main[\s\S]*<\/main>/)[0];
  assert.doesNotMatch(main, /<(?:script|img|iframe|b)\b/i);
  assert.doesNotMatch(main, /<[^>]+\s(?:on\w+|href="javascript:)/i);
  assert.ok(main.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'markup is shown as text');
  assert.equal([...main.matchAll(/class="detail"/g)].length, 2, 'a blank line starts a paragraph');
  assert.equal([...main.matchAll(/href="\/projects\/studio-home-lab\/"/g)].length, 1, 'a repeated project is linked once');
  assert.ok(home.includes('Four &lt;b&gt;x&lt;/b&gt;'));
});

test('bad entries stop the build without repeating their text', async () => {
  const marker = 'zebra-marker';
  const cases = [
    ['impossible date', { [`2026-01-31-${marker}.md`]: update({ title: marker, date: '2026-02-30' }) }, /calendar day/],
    ['timestamp', { [`2026-01-31-${marker}.md`]: update({ title: marker, date: '2026-01-31T23:30:00-06:00' }) }, /calendar day/],
    ['future date', { [`2099-01-01-${marker}.md`]: update({ title: marker, date: '2099-01-01' }) }, /future/],
    ['colliding filenames', { '2026-01-31-a-b.md': update(), [`2026-01-31-A ${marker}.md`]: update({ title: 'Other' }) }, /names must look like/],
    ['subfolder', { [`${marker}/2026-01-31-a.md`]: update() }, /names must look like/],
    ['Markdown body', { [`2026-01-31-${marker}.md`]: `${update()}<script>${marker}</script>\n` }, /below the frontmatter/],
    ['repeated title', { '2026-01-31-a.md': update({ title: `${marker} one` }), '2026-01-30-b.md': update({ title: `${marker.toUpperCase()}: One!`, date: '2026-01-30' }) }, /repeats another entry/],
    ['unknown project', { '2026-01-31-a.md': update({ extra: `projects: [${marker}]\n` }) }, /unknown project/],
    ['slug override', { '2026-01-31-a.md': update({ extra: 'slug: same\n' }), '2026-01-30-b.md': update({ title: 'Other', date: '2026-01-30', extra: 'slug: same\n' }) }, /slug/],
    ['invalid status', { '2026-01-31-a.md': update({ status: 'Shipped' }) }, /status/],
  ];
  for (const [name, files, expected] of cases) {
    const { ok, log } = await build(files);
    assert.ok(!ok, `${name} must stop the build`);
    assert.match(log, expected, name);
    assert.doesNotMatch(log, new RegExp(marker, 'i'), `${name} must not echo file text`);
  }
});
