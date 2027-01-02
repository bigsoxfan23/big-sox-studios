import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

// Test the production HTML, including Astro rendering, on every public route.
// Run npm run build before this test so dist reflects the current source.
const pages = await readdir(new URL('../dist/', import.meta.url), { recursive: true });
const routes = pages.filter((path) => path.endsWith('.html') && !path.startsWith('admin/') && !path.startsWith('officetour/'));
assert.ok(routes.includes('index.html'), 'Build the public site before running these tests');
const text = (html) => html.replace(/<img\b[^>]*alt="([^"]*)"[^>]*>/g, '$1').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const links = (html) => [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)]
  .map(([, href, label]) => [text(label), href]);
const primary = [
  ['Projects', '/projects'], ['AI Agents', '/ai-agents'], ['Our Story', '/our-story/'], ['Office Tour', '/officetour/'],
  ['Austin Favorites', '/austin-favorites'], ['About', '/about'], ['Newsletter', '/newsletter'],
];

for (const route of routes) {
  const html = await readFile(new URL(`../dist/${route}`, import.meta.url), 'utf8');
  const header = html.match(/<header\b[^>]*class="site-header"[^>]*>[\s\S]*?<\/header>/)?.[0];
  test(`${route}: public header destinations and accessible Sign In entries`, () => {
    assert.ok(header, 'Shared public header exists');
    const menus = [...header.matchAll(/<ul\b[^>]*class="sign-in-options"[^>]*>([\s\S]*?)<\/ul>/g)];
    assert.equal(menus.length, 2, 'Desktop and mobile Sign In lists');
    for (const [list, content] of menus) {
      assert.match(list, /aria-label="Sign In options"/);
      const entries = [...content.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map((entry) => entry[1]);
      assert.equal(entries.length, 2);
      assert.deepEqual(links(entries[0]), [['Member Sign In', 'https://members.bigsoxstudios.com/app']]);
      assert.doesNotMatch(entries[0], /target=|onclick/i);
      assert.deepEqual(links(entries[1]), [['Employee Sign In', 'https://owner.bigsoxstudios.com/']]);
      assert.doesNotMatch(entries[1], /target=/, 'Employee link stays in this window');
    }
    assert.match(header, /<details\b[^>]*class="sign-in-menu"[^>]*>\s*<summary[^>]*>Sign In /);
    assert.match(header, /<summary\b[^>]*aria-label="Navigation"/);
    assert.match(header, /aria-label="Toggle color theme"/);
    assert.doesNotMatch(header, /<(?:form|input|iframe)\b|role="menu"|aria-expanded=/i);
    // The complete destination allowlist also prevents staging/private shortcuts.
    assert.deepEqual(links(header), [
      ['Big Sox Studios', '/'], ...primary, ['Members ↗', '/members'],
      ['Member Sign In', 'https://members.bigsoxstudios.com/app'],
      ['Employee Sign In', 'https://owner.bigsoxstudios.com/'],
      ...primary.map(([label, href]) => [`${label}↗`, href]),
      ['Member Sign In', 'https://members.bigsoxstudios.com/app'],
      ['Employee Sign In', 'https://owner.bigsoxstudios.com/'],
    ]);
    for (const name of ['Primary navigation', 'Mobile navigation']) {
      const nav = header.match(new RegExp(`<nav\\b[^>]*aria-label="${name}"[^>]*>([\\s\\S]*?)<\\/nav>`));
      assert.ok(nav, `${name} retains its accessible label`);
      assert.deepEqual(links(nav[1]).slice(0, primary.length)
        .map(([label, href]) => [label.replace(/↗$/, ''), href]), primary);
    }
    assert.match(header, /aria-label="Members area — information and invitations"/);
  });
}

test('CMS editor is copied unchanged into the build', async () => {
  assert.equal(
    await readFile(new URL('../dist/admin/index.html', import.meta.url), 'utf8'),
    await readFile(new URL('../public/admin/index.html', import.meta.url), 'utf8'),
  );
});

test('office tour: ships whole, links home, and is easy to find from the homepage', async () => {
  const dist = new URL('../dist/', import.meta.url);
  const tour = await readFile(new URL('officetour/index.html', dist), 'utf8');
  assert.match(tour, /<base href="\/officetour\/">/);
  assert.match(tour, /id="brand" href="\/"/);
  const parts = await Promise.all(['hq.js', 'kit.js', 'cast.js'].map((file) => readFile(new URL(`officetour/${file}`, dist), 'utf8')));
  const files = new Set([tour, ...parts].flatMap((source) => [...source.matchAll(/['"(](?:\.\/)?([\w.-]+\.(?:js|webp|png|woff2))['")]/g)].map(([, file]) => file)));
  assert.ok(files.size >= 8, 'Finds the files the tour loads');
  for (const file of files) await readFile(new URL(`officetour/${file}`, dist));
  assert.doesNotMatch(tour + parts.join(''), /\bfetch\(|XMLHttpRequest|WebSocket/, 'The tour is pretend and talks to nothing');
  const main = (await readFile(new URL('index.html', dist), 'utf8')).match(/<main\b[\s\S]*<\/main>/)[0];
  assert.equal(main.split('href="/officetour/"').length - 1, 1, 'One dedicated tour banner');
  assert.ok(main.indexOf('class="tour ') > main.indexOf('id="explore"'), 'Tour follows the studio introduction and project gateways');
  assert.match(main, /href="\/our-story\/"/);
});

test('homepage: public work comes first, and unfinished pages do not promise more than they have', async () => {
  const main = (await readFile(new URL('../dist/index.html', import.meta.url), 'utf8')).match(/<main\b[\s\S]*<\/main>/)[0];
  assert.ok(main.indexOf('id="explore"') < main.indexOf('href="/members"'), 'Members comes after the four doors');
  const actions = [...main.matchAll(/<strong\b[^>]*>([\s\S]*?)<\/strong>/g)].map(([, label]) => text(label));
  assert.equal(new Set(actions).size, 4, 'Each door says where it goes');
  assert.doesNotMatch(main, /in development|undefined/i);
  for (const route of ['newsletter', 'austin-favorites']) {
    assert.doesNotMatch(await readFile(new URL(`../dist/${route}/index.html`, import.meta.url), 'utf8'), /Foundation|implementation batch/);
  }
});

test('story introduces the name, real work and fictional universe without changing access', async () => {
  const story = await readFile(new URL('../dist/our-story/index.html', import.meta.url), 'utf8');
  const main = story.match(/<main\b[\s\S]*<\/main>/)[0];
  assert.match(main, /bigsoxfan/);
  assert.match(main, /Boston Red Sox/);
  assert.match(main, /first Xbox/);
  assert.match(main, /not affiliated/);
  assert.match(main, /Real things we make/);
  assert.match(main, /make-believe office/);
  for (const name of ['Socket', 'Otto', 'Porter', 'Trace']) assert.match(main, new RegExp(name));
  assert.match(main, /In development/);
  assert.doesNotMatch(main, /<(?:form|input|iframe)\b/);
});
