import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { build, root, update } from './support/update-builds.mjs';
import { checkUpdateText, foldArchive, isCalendarDate, isUpdateFilename, studioToday } from '../src/lib/update-files.mjs';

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
  // The page's own same-origin script is the one tag allowed.
  const main = archive.match(/<main[\s\S]*<\/main>/)[0].replace('<script src="/updates-fold.js"></script>', '');
  assert.doesNotMatch(main, /<(?:script|img|iframe|b)\b/i);
  assert.doesNotMatch(main, /<[^>]+\s(?:on\w+|href="javascript:)/i);
  assert.ok(main.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'markup is shown as text');
  assert.equal([...main.matchAll(/class="detail"/g)].length, 2, 'a blank line starts a paragraph');
  assert.equal([...main.matchAll(/href="\/projects\/studio-home-lab\/"/g)].length, 1, 'a repeated project is linked once');
  assert.ok(home.includes('Four &lt;b&gt;x&lt;/b&gt;'));
});

test('older updates fold by year, with nothing lost', async () => {
  const days = [...Array.from({ length: 11 }, (_, i) => `2026-02-${String(i + 1).padStart(2, '0')}`), '2025-12-30', '2025-06-01'].sort().reverse();
  const folded = foldArchive(days.map((day) => ({ date: new Date(day) })));
  assert.deepEqual(folded.map(({ year, items }) => [year, items.length]), [[undefined, 10], [2026, 1], [2025, 2]]);
  assert.deepEqual(foldArchive([]), [{ items: [] }]);

  const { folder, ok, log } = await build(Object.fromEntries(days.map((day) => [`${day}-a.md`, update({ title: day, date: day })])));
  assert.ok(ok, log);
  const { archive } = await checkSite(folder);
  const [open, ...older] = archive.split('<details class="older"');
  assert.equal([...open.matchAll(/<article /g)].length, 10);
  assert.deepEqual(older.map((part) => [...part.matchAll(/<article /g)].length), [1, 2]);
});

// Every name, value and key below contains the marker, so any echo is caught.
const marker = 'zebra-marker';
const named = (text) => ({ [`2026-01-31-${marker}.md`]: text });
const failures = {
  'impossible date': [named(update({ title: marker, date: '2026-02-30' })), /file 1 of 1.*calendar day/],
  timestamp: [named(update({ title: marker, date: '2026-01-31T23:30:00-06:00' })), /calendar day/],
  'future date': [{ [`2099-01-01-${marker}.md`]: update({ title: marker, date: '2099-01-01' }) }, /future/],
  'colliding filenames': [{ '2026-01-31-a-b.md': update(), [`2026-01-31-A ${marker}.md`]: update({ title: 'Other' }) }, /names must look like/],
  subfolder: [{ [`${marker}/2026-01-31-a.md`]: update() }, /names must look like/],
  'Markdown body': [named(`${update()}<script>${marker}</script>\n`), /below the frontmatter/],
  'repeated title': [{ '2026-01-31-a.md': update({ title: `${marker} one` }), '2026-01-30-b.md': update({ title: `${marker.toUpperCase()}: One!`, date: '2026-01-30' }) }, /repeats another entry/],
  'unknown project': [named(update({ extra: `projects: [${marker}]\n` })), /unknown project/],
  'slug override': [named(update({ extra: `slug: ${marker}\n` })), /field that is not allowed/],
  'unknown field': [named(update({ extra: `${marker}-key: ${marker}\n` })), /field that is not allowed/],
  'invalid status': [named(update({ status: marker })), /status is missing or not allowed/],
  'wrong type': [named(update({ extra: `detail: { ${marker}: 1 }\n` })), /detail is missing or not allowed/],
  'too long': [named(update({ summary: `${marker}${'x'.repeat(320)}` })), /summary is missing or not allowed/],
  'malformed YAML': [named(update({ extra: `detail: [${marker}\n` })), /not valid YAML/],
  'repeated YAML key': [named(update({ extra: `title: ${marker}\n` })), /not valid YAML/],
  'undefined YAML alias': [named(update({ extra: `detail: *${marker}\n` })), /not valid YAML/],
};
for (const [name, [files, expected]] of Object.entries(failures)) {
  test(`a bad entry stops the build and is not echoed: ${name}`, async () => {
    const { ok, log } = await build(files);
    assert.ok(!ok, 'the build must stop');
    assert.match(log, expected);
    assert.doesNotMatch(log, new RegExp(marker, 'i'), 'the log repeats a name, value or key');
  });
}

test('mistakes in project pages are not echoed either', async () => {
  const path = `src/content/projects/${marker}.md`;
  for (const [text, expected] of [
    [`---\ntitle: [${marker}\n---\n`, /Projects:[\s\S]*not valid YAML/],
    [`---\ntitle: ${marker}\nslug: x\nheroMedia: ${marker}\n---\n`, /Projects:[\s\S]*heroMedia is missing or not allowed/],
  ]) {
    const { ok, log } = await build({ '.gitkeep': '' }, { [path]: text });
    assert.ok(!ok);
    assert.match(log, expected);
    assert.doesNotMatch(log, new RegExp(marker, 'i'));
  }
});
