import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkAsset, checkPath, findPrivateDetails, parseTerms, safeName } from '../scripts/check-public-content.mjs';

// Everything here is invented. Credential-like samples are assembled at run time.
const run = 'Ab3dEf6hIj9kLm2nOp5q';
const rulesFor = (text, terms) => findPrivateDetails(text, terms).map(({ rule }) => rule);

test('each kind of private detail is reported', () => {
  for (const [rule, ...samples] of [
    ['IP address', 'Runs at 192.0.2.10', 'Runs at 192.0.2.10.', 'version 10.0.0.5', 'Runs at 2001:db8::1', 'at [2001:db8:0:0:0:0:0:1]:80', 'fe80::1 answers', 'See ::ffff:192.0.2.1'],
    ['private hostname', 'See box.example.ts.net', 'printer.local'],
    ['private workspace or console link', 'https://app.notion.com/p/abc'],
    ['staging or preview host', 'https://members-staging.bigsoxstudios.com', 'x.workers.dev'],
    ['credential', `api_key: ${run}`, `"token": "${run}"`, `Bearer ${run}`, `ghp${'_'}${run}`, `password is hunter22`, `eyJ${run}.${run}.x`],
    ['internal task, ticket or PR reference', 'Finished Task #28'],
    ['internal identifier', 'f'.repeat(40)],
    ['phone number', 'Call 512-555-0100', 'Call 5125550100', 'Call (512) 555-0100', 'Call +15125550100', 'Call +44 20 7946 0958', 'Call 512.555.0100'],
    ['street address', 'Visit 123 Example Street', '4500 N Sample Oaks Blvd, Austin', '9 Test Cv'],
    ['email address', 'someone@example.com', 'someone&#64;example&#46;com', 'someone&commat;example&period;com', 'someone%40example.com', 'someone [at] example [dot] com', 'someone at example dot com', 'some\u200bone@example.com', 'some<b></b>one@example.com'],
  ]) for (const text of samples) assert.ok(rulesFor(text).includes(rule), `${rule}: ${text}`);
});

test('ordinary copy is accepted', () => {
  for (const text of [
    'On October 23, 2026 we finished version 2.1. Write to support@bigsoxstudios.com.',
    'Released version 1.2.3.4 and v2.0.0.1 today.', 'The secret: patience and good socks.', 'Our secret is preparation.', 'The token: a paper ticket.',
    'It ran from 10:30 to 11:45.', 'Ratio 16:9, then 4:3:2.', 'We counted 1234567890 stitches.', 'Built 12 agents on the way home.',
    'We looked at three designs, then met at the studio.', 'date: 2026-10-23', 'https://bigsoxstudios.com/projects/studio-home-lab/', 'A::B', 'a 3 Way tie',
  ]) assert.deepEqual(rulesFor(text), [], text);
});

test('private terms match when split or disguised, and short ones only as words', () => {
  const terms = parseTerms('Example Codename\r\n\nAl\n');
  for (const text of ['example codename', 'Example-Codename', 'exam\nple code\nname', 'E x a m p l e codename', 'ex&#97;mple codename', 'ex\u00adample codename', 'Ask Al.']) {
    assert.ok(rulesFor(text, terms).includes('private term'), JSON.stringify(text));
  }
  assert.deepEqual(rulesFor('Also, an example of a code.', terms), []);
  assert.deepEqual(findPrivateDetails('First line\nThe example codename ships', terms), [{ line: 2, rule: 'private term' }]);
});

test('file names are screened, and unsafe ones are not printed', () => {
  const terms = parseTerms('Example Codename');
  assert.equal(safeName('src/content/updates/2026-01-31-a.md', 1, terms), 'src/content/updates/2026-01-31-a.md');
  for (const path of ['src/content/someone@example.com.md', 'src/content/updates/2026-01-31-example-codename.md', 'src/content/a b.md']) {
    assert.equal(safeName(path, 4, terms), 'file 4 (name hidden)');
  }
  assert.ok(checkPath('src/content/example-codename.md', terms).length);
  assert.ok(checkPath('src/content/someone@example.com.md', terms).length);
});

test('assets are checked for metadata and private terms', () => {
  assert.deepEqual(checkAsset(Buffer.from([1, 2, 3]), []), []);
  assert.match(checkAsset(Buffer.from('\xff\xe1Exif\0\0', 'latin1'), []).join(), /metadata/);
  assert.match(checkAsset(Buffer.from('<svg>Example Codename</svg>'), parseTerms('example codename')).join(), /private term/);
});

// The command itself, in a throwaway repository.
const folder = mkdtempSync(join(tmpdir(), 'content-check-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const repo = join(folder, 'repo');
const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
const commit = (path, text, message = 'Edit', email = 'noreply@github.com') => {
  mkdirSync(join(repo, path, '..'), { recursive: true });
  writeFileSync(join(repo, path), text);
  git('add', '-A');
  git('-c', 'user.name=Studio', '-c', `user.email=${email}`, 'commit', '-qm', message);
};
const check = (args = [], env = {}) => {
  const base = { ...process.env, ...env };
  if (!('PRIVATE_TERMS_FILE' in env)) delete base.PRIVATE_TERMS_FILE;
  const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/check-public-content.mjs', ...args], { cwd: repo, encoding: 'utf8', env: base });
  return { status, output: stdout + stderr };
};
test('the command checks everything a push would publish and never repeats it', () => {
  mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  cpSync(fileURLToPath(new URL('../scripts/check-public-content.mjs', import.meta.url)), join(repo, 'scripts/check-public-content.mjs'));
  mkdirSync(join(repo, 'src/data'), { recursive: true });
  commit('src/content/a.md', 'Hello\n');
  git('branch', 'base');
  const terms = join(folder, 'terms.txt');
  writeFileSync(terms, 'Example Codename\n');
  const env = { PRIVATE_TERMS_FILE: terms };
  const outgoing = (extra = []) => check(['--outgoing', 'base', ...extra], env);
  const fails = ({ status, output }, expected) => {
    assert.equal(status, 1, output);
    assert.match(output, expected);
    assert.doesNotMatch(output, /codename|someone|192\.0\.2|terms\.txt|content-check-/i, 'private text or a path was printed');
  };

  assert.equal(check().status, 0);
  fails(check(['--outgoing', 'base']), /needs PRIVATE_TERMS_FILE/);
  fails(check([], { PRIVATE_TERMS_FILE: join(folder, 'someone@example.com.txt') }), /could not be read/);
  writeFileSync(join(repo, 'list.txt'), 'Example Codename\n');
  fails(check([], { PRIVATE_TERMS_FILE: join(repo, 'list.txt') }), /outside this repository/);
  rmSync(join(repo, 'list.txt'));
  fails(outgoing(), /no outgoing commits/);

  commit('src/content/a.md', 'Hello again\n');
  assert.equal(outgoing().status, 0, outgoing().output);
  const pr = join(folder, 'pr.md');
  writeFileSync(pr, 'About the example codename\n');
  fails(outgoing([pr]), /pull request text, line 1: private term/);

  const reset = () => git('reset', '-q', '--hard', 'base');
  // Removed again later, but still public in history.
  commit('docs/x.md', 'example codename\n'); commit('docs/x.md', 'clean\n');
  fails(outgoing(), /commit 2 of 3, docs\/x\.md: private term in an added line/); reset();
  commit('docs/x.md', 'clean\n', 'Mention Example Codename');
  fails(outgoing(), /in the commit message/); reset();
  commit('docs/x.md', 'clean\n', 'Edit', 'someone@example.com');
  fails(outgoing(), /not a public address/); reset();
  commit('src/content/someone@example.com.md', 'See 192.0.2.10\n');
  fails(outgoing(), /name hidden/); reset();
  commit('public/x.jpg', Buffer.from('\xff\xe1Exif\0\0', 'latin1'));
  fails(outgoing(), /metadata/); reset();
  assert.doesNotMatch(check(['--outgoing', 'no-such-example codename'], env).output, /codename/i);
});
