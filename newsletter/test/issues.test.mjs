import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from '../../tests/support/update-builds.mjs';
import { canSend, emailDigest, issueEmail, quietEmail, UNSUBSCRIBE } from '../../src/lib/newsletter-email.mjs';

const sample = await readFile(new URL('./sample-issue.json', import.meta.url), 'utf8');
const NAME = 'src/content/newsletter/2027-01-07-ten-socks.json';
const data = { id: '2027-01-07-a', number: 1, sendOn: '2027-01-07', title: 'T', summary: 'S', story: ['One'], button: { label: 'Go', href: 'https://bigsoxstudios.com/' }, socks: [] };

test('one file becomes the archive page, and the site seals the exact email the private Worker will build', async () => {
  const { folder, ok, log } = await build({}, { [NAME]: sample });
  assert.ok(ok, log);
  const read = (path) => readFile(join(folder, 'dist/newsletter', path), 'utf8');
  // The private Worker reads the same raw file and must reach the same fingerprint.
  const email = issueEmail({ ...JSON.parse(sample), id: '2027-01-07-ten-socks' });
  const { notes } = JSON.parse(await readFile(new URL('../../src/data/newsletter-quiet.json', import.meta.url), 'utf8'));
  const all = [email, ...notes.map(quietEmail)];
  const seal = await read('seal.json');
  assert.deepEqual(JSON.parse(seal), { version: 1, emails: Object.fromEntries(await Promise.all(all.map(async (item) => [item.id, await emailDigest(item)]))) });
  assert.doesNotMatch(seal, /laundry|<|RESEND/, 'the seal holds no content');
  assert.equal(email.subject, 'We built an office. It’s missing ten socks.');
  assert.ok(all.every(canSend));
  const page = await read('2027-01-07-ten-socks/index.html');
  for (const words of ['Honorary Chief Sock Finder', 'treehouse with a better lock', 'issue 1']) for (const version of [email.html, page]) assert.ok(version.includes(words), words);
  assert.doesNotMatch(page, /RESEND/);
  for (const [, src] of all.map(({ html }) => html).join('').matchAll(/<img src="([^"]+)"/g)) {
    assert.match(src, /^https:\/\/bigsoxstudios\.com\/newsletter\/[\w-]+\.(?:png|jpg)$/);
    await readFile(join(folder, 'dist', new URL(src).pathname));
  }
});

for (const [name, files] of Object.entries({
  'a sending day that is not a Thursday': { 'src/content/newsletter/2027-01-08-ten-socks.json': sample.replace('2027-01-07', '2027-01-08') },
  'a filename that does not match the sending day': { 'src/content/newsletter/2027-01-14-ten-socks.json': sample },
  'two issues on one day': { [NAME]: sample, 'src/content/newsletter/2027-01-07-other.json': sample.replace('"number": 1', '"number": 2') },
  'a missing picture': { [NAME]: sample.replace('office.jpg', 'nowhere.jpg') },
  'text the site would have to tidy up': { [NAME]: sample.replace('"title": "We', '"title": " We') },
  'an unknown field': { [NAME]: sample.replace('"number": 1', '"number": 1, "sendNow": true') }
})) test(`the build stops for ${name}`, async () => {
  const { ok, log } = await build({}, files);
  assert.equal(ok, false);
  assert.doesNotMatch(log, /laundry|treehouse/, 'public build logs never repeat the issue');
});

test('text is escaped, and an email that could not be sent is caught', () => {
  const { html } = issueEmail({ ...data, title: '<script>alert(1)</script>', story: ['a & b "c"'] });
  assert.doesNotMatch(html, /<script|a & b/);
  assert.ok(canSend(issueEmail(data)));
  assert.equal(canSend(issueEmail({ ...data, story: ['{{{contact.email}}}'] })), false);
  assert.equal(canSend({ ...issueEmail(data), html: '<p>No way out</p>' }), false);
});

test('every email has exactly one unsubscribe link and stays far below the size where Gmail cuts it off', () => {
  for (const { html, text } of [issueEmail({ ...data, story: Array(4).fill('x'.repeat(600)), socks: Array(4).fill({ lead: 'L'.repeat(90), text: 'x'.repeat(320) }) }), quietEmail({ id: 'q', title: 'T', story: ['S'] })]) {
    assert.equal(html.split(UNSUBSCRIBE).length, 2);
    assert.equal(text.split(UNSUBSCRIBE).length, 2);
    assert.ok(html.length < 20000);
  }
});
