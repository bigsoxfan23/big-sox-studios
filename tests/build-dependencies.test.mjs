// The site build uses astro > svgo > css-select > domutils. package.json overrides
// css-select to 7 because css-select 6 can only use domutils 3, which has open advisories.
// SVGO 4.1 still asks for css-select 6, so these tests are what allows the override.
// Remove the override (keep the tests) once SVGO itself depends on css-select 7 or later.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const lock = JSON.parse(readFileSync(new URL('package-lock.json', root), 'utf8')).packages;
// Same lookup Node uses: the nearest node_modules first.
const installed = (from, name) => {
 for (let at = from; ; at = at.slice(0, Math.max(at.lastIndexOf('/node_modules/'), 0))) {
  const path = `${at ? `${at}/` : ''}node_modules/${name}`;
  if (lock[path]) return path;
  assert.ok(at, `${name} is not installed for ${from}`);
 }
};
const select = installed(installed(installed('', 'astro'), 'svgo'), 'css-select');
// Only plain caret ranges (^1.2.3) are used here; anything else fails and needs a look.
const fits = (version, range) => {
 assert.match(range, /^\^[1-9]\d*\.\d+\.\d+$/);
 const [have, want] = [version, range.slice(1)].map(v => v.split('.').map(Number));
 return have[0] === want[0] && (have[1] - want[1] || have[2] - want[2]) >= 0;
};

test('css-select and everything below it get versions they were built for', () => {
 const seen = new Set();
 (function check(path) {
  if (seen.has(path)) return;
  seen.add(path);
  for (const [name, range] of Object.entries(lock[path].dependencies ?? {})) {
   const next = installed(path, name);
   assert.ok(fits(lock[next].version, range), `${path} needs ${name} ${range}, found ${lock[next].version}`);
   check(next);
  }
 })(select);
 assert.ok(seen.size > 5);
 // The tests below import these by name, so they must be the copies SVGO uses.
 for (const name of ['svgo', 'css-select', 'domhandler']) assert.equal(installed(select, name), `node_modules/${name}`);
 assert.equal(select, 'node_modules/css-select');
});
test('css-select works with its own default adapter', async () => {
 const { selectAll, selectOne, is } = await import('css-select');
 const { Document, Element, Text } = await import('domhandler');
 const make = (name, attributes, children = []) => { const node = new Element(name, attributes, children); children.forEach((c, i) => { c.parent = node; c.prev = children[i - 1] ?? null; c.next = children[i + 1] ?? null; }); return node; };
 const one = make('p', { class: 'a' }, [new Text('hello')]), two = make('p', { id: 'b' }), box = make('div', {}, [one, two]);
 const page = new Document([box]); box.parent = page;
 const ids = selector => selectAll(selector, page).map(n => n.attribs.id ?? n.attribs.class ?? n.name);
 assert.deepEqual(ids('p'), ['a', 'b']);
 assert.deepEqual(ids('div > p + p'), ['b']);
 assert.deepEqual(ids('p:first-child, #b'), ['a', 'b']);
 assert.deepEqual(ids('div:has(.a)'), ['div']);
 assert.deepEqual(ids('p:contains(hello)'), ['a']);
 assert.equal(selectOne('#b', page), two);
 assert.equal(is(one, 'p:not(#b)'), true);
});
test('SVGO gives the same output as it did with css-select 6', async () => {
 const { optimize } = await import('svgo');
 const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><style>.a{fill:red}#b>path{stroke:#00f}rect:first-child{fill:#0f0}</style><g id="b"><path class="c" d="M0 0h5v5z"/><path class="c d" d="M1 1h5v5z"/></g><g><rect width="3" height="3"/><rect class="a" width="2" height="2"/></g></svg>';
 const run = plugins => optimize(svg, { plugins }).data;
 assert.equal(run(['inlineStyles']), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><style>#b&gt;path{stroke:#00f}</style><g id="b"><path class="c" d="M0 0h5v5z"/><path class="c d" d="M1 1h5v5z"/></g><g><rect width="3" height="3" style="fill:#0f0"/><rect width="2" height="2" style="fill:red"/></g></svg>');
 assert.equal(run([{ name: 'removeAttributesBySelector', params: { selector: 'path.c:not(.d)', attributes: 'd' } }]), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><style>.a{fill:red}#b&gt;path{stroke:#00f}rect:first-child{fill:#0f0}</style><g id="b"><path class="c"/><path class="c d" d="M1 1h5v5z"/></g><g><rect width="3" height="3"/><rect class="a" width="2" height="2"/></g></svg>');
 assert.equal(run(['preset-default']), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><style><![CDATA[#b>path{stroke:#00f}]]></style><g id="b"><path d="M0 0h5v5z" class="c"/><path d="M1 1h5v5z" class="c d"/></g><path d="M0 0h3v3H0z" style="fill:#0f0"/><path d="M0 0h2v2H0z" style="fill:red"/></svg>');
});
