import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkBinary, checkFile, checkPath, checkText, findPrivateDetails, parseTerms, withoutReservedExamples } from '../scripts/check-public-content.mjs';

// Everything here is invented. "~" is removed at run time, so that this file does not
// itself contain the formats the check looks for.
const x = (text) => text.replaceAll('~', '');
const run = 'Ab3dEf6hIj9kLm2nOp5q';
const rulesFor = (text, terms) => findPrivateDetails(text, terms).map(({ rule }) => rule);
const names = (problems) => problems.join('\n');

const PRIVATE = {
  'IP address': ['Runs at 192.0.2.10', 'Runs at 192.0.2.10.', 'version 10~.0~.0.5', 'Runs at 2001:db8::1', 'at [2001:db8:0:0:0:0:0:1]:80', 'fe80~:~:1 answers', 'See ::ff~ff:192.0.2.1',
    'feed~:~:beef', 'dead~:beef~:~:cafe', 'abcd~:efab~:cdef~:abcd~:efab~:cdef~:abcd~:efab', 'FEED~:~:BEEF'],
  'private hostname': ['See box.sample.ts~.net', 'printer.lo~cal'],
  'private workspace or console link': ['https://app.notion~.com/p/abc'],
  'staging or preview host': ['https://members-stag~ing.bigsoxstudios.com', 'x.work~ers.dev'],
  credential: [`api_key: ${run}`, `"token": "${run}"`, `Bearer ${run}`, `ghp~_${run}`, 'password is hunter22', `eyJ${run}.${run}.x`,
    'Bearer abcdefghijklmnop', 'token: abcdefghijklmnop', 'secret=abcdefghijklmnop', 'password="sunshine"', 'password=sunshine', 'token: AbCdEfGhIjKl', 'Authorization: Basic abcdefghijklmnop=='],
  'internal task, ticket or PR reference': ['Finished Task~ #28', 'See PR~ #12'],
  'internal identifier': ['f'.repeat(40)],
  'phone number': ['Call 512-555-0100', 'Call 5125550100', 'Call (512) 555-0100', 'Call +1512~5550100', 'Call +44 20 79~46 0958', 'Call 512.555.0100'],
  'street address': ['Visit 123 Example Street', '4500 N Sample Oaks Blvd, Austin', '9 Test Cv', '123 example street', '123 EXAMPLE STREET', 'at 4500 n sample oaks blvd', '77 sample rd.',
    '1200 sample hollow drive', '12-14 Example Road', '221b Example St', '900 Ejemplo Ñandú Ave', '1200 Highway 71', 'P.O. Box 1234', 'po box 77', '45 East 5th Street'],
  'email address': ['someone@example.com', 'someone~&#64;~example&#46;com', 'someone~&commat;~example&period;com', 'someone~%40~example.com', 'someone~ [at]~ example [dot] com', 'someone at~ example dot com',
    'some\u200bone@example.com', 'some<b></b>one@example.com', 'someone~&amp;#64;~example.com', 'someone~&amp;amp;#x40;~example.com', 'someone~%2540~example.com', 'someone~@~bücher.example', 'jürgen@example.com',
    'someone@xn--bcher-kva.example', 'someone~@~пример.рф', 'someone~@~example.xn--p1ai', 'someone~＠~example.com', 'someone@example。com'],
};
for (const [rule, samples] of Object.entries(PRIVATE)) {
  test(`reported: ${rule}`, () => {
    for (const text of samples.map(x)) assert.ok(rulesFor(text).includes(rule), text);
  });
}

test('ordinary copy is accepted', () => {
  for (const text of [
    'On October 23, 2026 we finished version 2.1. Write to support@bigsoxstudios.com.',
    'Released version 1.2.3.4 and v2.0.0.1 today.', 'The secret: patience and good socks.', 'Our secret is preparation.', 'The token: a paper ticket.', 'The password is required.', 'Basic instructions and bearer bonds.',
    'It ran from 10:30 to 11:45.', 'Ratio 16:9, then 4:3:2.', 'We counted 1234567890 stitches.',
    'Built 12 agents on the way home.', 'Two of 14 people drive there.', '3 projects down the road', 'In 2026 studio road trips return.', 'We shipped 5 builds in a loop.', '10 minutes of court time', '40 songs that place well', 'a 3 Way tie', 'Top 10 ways to place a bet',
    'We looked at three designs, then met at the studio.', 'Meet at noon.', 'date: 2026-10-23', 'https://bigsoxstudios.com/projects/studio-home-lab/', 'A::B', 'std::vector', 'npm@10.9.4 and actions/checkout@v4', 'Follow @bigsox today', 'Fish &amp; chips at 100%',
  ]) assert.deepEqual(rulesFor(text), [], text);
});

test('private terms match when split or disguised, and short ones only as words', () => {
  const terms = parseTerms('Example Codename\r\n\nAl\n');
  for (const text of ['example codename', 'Example-Codename', 'exam\nple code\nname', 'E x a m p l e codename', 'ex&#97;mple codename', 'ex&amp;#97;mple codename', 'ex\u00adample codename', 'Ask Al.']) {
    assert.ok(rulesFor(text, terms).includes('private term'), JSON.stringify(text));
  }
  assert.deepEqual(rulesFor('Also, an example of a code.', terms), []);
  assert.deepEqual(findPrivateDetails('First line\nThe example codename ships', terms), [{ line: 2, rule: 'private term' }]);
});

test('only code files may hold reserved examples, hashes and task numbers', () => {
  const samples = 'someone@example.com 192.0.2.10 2001:db8::1 512-555-0100';
  const codeOnly = x(`${'f'.repeat(40)} 127.0.~0.1 Task~ #28`);
  for (const path of ['tests/a.test.mjs', 'scripts/a.mjs', 'src/lib/a.ts', 'owner-canary/tests/a.json']) {
    assert.deepEqual(checkText(path, `${samples} ${codeOnly}`), [], path);
    for (const real of ['someone~@~real-looking.org', '10~.0~.0.5', '512-867-53~09', `ghp~_${run}`, `token = '${run}'`, 'a.work~ers.dev'].map(x)) assert.ok(checkText(path, real).length, `${path}: ${real}`);
  }
  for (const path of ['docs/a.md', 'src/content/a.md', 'src/data/a.json', 'public/a.svg', 'README.md', 'tests/README.md', 'notes.txt', 'new-folder/a.mjs']) {
    const found = names(checkText(path, `${samples} ${codeOnly}`).map(({ rule }) => rule));
    for (const rule of ['email address', 'IP address', 'phone number', 'internal identifier', 'internal task, ticket or PR reference']) assert.ok(found.includes(rule), `${path}: ${rule}`);
  }
  assert.match(withoutReservedExamples(x('someone~@~example.com.evil.org')), /evil/);
});

test('file names are held to the full rules everywhere', () => {
  const terms = parseTerms('Example Codename');
  for (const folder of ['src/content', 'docs', 'tests', 'public', '.github']) {
    assert.match(names(checkPath(`${folder}/${x('someone~@~example.com')}.md`)), /email address/, folder);
    assert.match(names(checkPath(`${folder}/call-512-555-0100.md`)), /phone number/, folder);
    assert.match(names(checkPath(`${folder}/example-codename.md`, terms)), /private term/, folder);
    assert.deepEqual(checkPath(`${folder}/2026-01-31-short-title.md`, terms), []);
  }
});

test('assets are checked as text or as binary', () => {
  const svg = (text) => names(checkFile('public/a.svg', Buffer.from(text)));
  assert.match(svg('<svg><text>someone@example.com</text></svg>'), /line 1: email address/);
  assert.match(svg('<svg><!-- 123 Example Street --></svg>'), /street address/);
  assert.equal(svg('<svg viewBox="0 0 10 10"><path d="M0 512 555 0100 L 5125550100 1"/></svg>'), '', 'coordinates are not phone numbers');
  assert.match(svg('<svg title="5125550100"/>'), /phone number/);
  assert.deepEqual(checkBinary(Buffer.from([1, 0, 3])), []);
  assert.match(names(checkBinary(Buffer.from('\0\xff\xe1Exif\0\0', 'latin1'))), /metadata/);
  assert.match(names(checkFile('public/a.bin', Buffer.from('\0by someone@example.com\0'))), /email address inside the asset/);
  assert.match(names(checkBinary(Buffer.from('\0by example codename\0'), parseTerms('example codename'))), /private term/);
  assert.match(names(checkFile('src/data/a.json', Buffer.from('{"a": oops}'))), /not valid JSON/);
});

// The command itself, in throwaway repositories. Each private sample carries a word
// from ECHO, so any repeated name, value or path is caught.
const ECHO = /codename|someone|192\.0\.2|terms\.txt|content-check-|zebra|\.md\b|\.svg\b|\.jpg\b/i;
const folder = mkdtempSync(join(tmpdir(), 'content-check-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const terms = join(folder, 'terms.txt');
writeFileSync(terms, 'Example Codename\n');
const pr = join(folder, 'pr.md');
writeFileSync(pr, 'A clean title\n\nClean text.\n');

function repository(name) {
  const repo = join(folder, name);
  mkdirSync(join(repo, 'src/data'), { recursive: true });
  mkdirSync(join(repo, 'scripts'));
  cpSync(fileURLToPath(new URL('../scripts/check-public-content.mjs', import.meta.url)), join(repo, 'scripts/check-public-content.mjs'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Studio', '-c', 'user.email=noreply@github.com', ...args], { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
  const write = (path, text) => { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), text); };
  const commit = (path, text, message = 'Edit', ...options) => { write(path, text); git('add', '-A'); git('commit', '-qm', message, ...options); };
  git('init', '-q', '-b', 'main');
  commit('src/content/a.md', 'Hello\n');
  git('checkout', '-q', '-b', 'work');
  const check = (args = ['--outgoing', 'main', pr], env = { PRIVATE_TERMS_FILE: terms }) => {
    const base = { ...process.env };
    delete base.PRIVATE_TERMS_FILE;
    const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/check-public-content.mjs', ...args], { cwd: repo, encoding: 'utf8', env: { ...base, ...env } });
    return { status, output: stdout + stderr };
  };
  const fails = (expected, result = check()) => {
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, expected);
    assert.doesNotMatch(result.output, ECHO, 'private text, a name or a path was printed');
  };
  const passes = (result = check()) => assert.equal(result.status, 0, result.output);
  return { repo, git, write, commit, check, fails, passes };
}

test('the command stops safely when it cannot do its job', () => {
  const { repo, commit, check, fails, passes, write } = repository('setup');
  passes(check([], {}));
  fails(/no outgoing commits/);
  commit('src/content/a.md', 'Hello again\n');
  passes();
  fails(/needs PRIVATE_TERMS_FILE/, check(['--outgoing', 'main', pr], {}));
  fails(/title and text file/, check(['--outgoing', 'main']));
  fails(/pull request text file could not be read/, check(['--outgoing', 'main', join(folder, 'someone.md')]));
  fails(/private terms file could not be read/, check([], { PRIVATE_TERMS_FILE: join(folder, x('someone~@~example.com.txt')) }));
  fails(/unexpected error/, check(['--outgoing', 'no-such-codename', pr]));
  write('list.txt', 'Example Codename\n');
  fails(/outside this repository/, check([], { PRIVATE_TERMS_FILE: join(repo, 'list.txt') }));
});

test('content findings give a position, never a name', () => {
  const { write, check, fails } = repository('content');
  write('src/content/zebra-person.md', 'Call 512-555-0100\n');
  fails(/content file 2 of 2, line 1: phone number/, check([], {}));
  write('src/data/zebra.json', '{"zebra": oops}\n');
  fails(/not valid JSON/, check([], {}));
});

const outgoing = {
  'email in a documentation file name': [({ commit }) => commit(x('docs/someone~@~example.com.md'), 'clean\n'), /commit 1 of 1, file 1 of 1, email address in the file name/],
  'email in documentation text': [({ commit }) => commit('docs/x.md', 'Hi\nask someone@example.com\n'), /file 1 of 1, line 2: email address/],
  'email in a commit message': [({ commit }) => commit('docs/x.md', 'clean\n', 'Ask someone@example.com'), /email address in the commit message/],
  'address in a commit message': [({ commit }) => commit('docs/x.md', 'clean\n', 'Moved to 123 zebra street'), /street address in the commit message/],
  'email in an SVG': [({ commit }) => commit('public/x.svg', '<svg><text>someone@example.com</text></svg>'), /line 1: email address/],
  'email inside a binary asset': [({ commit }) => commit('public/x.jpg', Buffer.from('\0 by someone@example.com \0', 'latin1')), /email address inside the asset/],
  'photo metadata': [({ commit }) => commit('public/x.jpg', Buffer.from('\0\xff\xe1Exif\0\0', 'latin1')), /metadata/],
  'unknown file type': [({ commit }) => commit('zebra/x.zebra', 'someone@example.com\n'), /line 1: email address/],
  'private author email': [({ commit }) => commit('docs/x.md', 'clean\n', 'Edit', '--author=Studio <someone@example.com>'), /not a public address/],
  'private author name': [({ commit }) => commit('docs/x.md', 'clean\n', 'Edit', '--author=Example Codename <noreply@github.com>'), /private term in the commit message or author name/],
  'private co-author': [({ commit }) => commit('docs/x.md', 'clean\n', 'Edit\n\nCo-authored-by: A <someone@example.com>'), /email address in the commit message/],
  'private branch name': [({ commit, git }) => { git('checkout', '-q', '-b', 'fix/example-codename'); commit('docs/x.md', 'clean\n'); }, /branch name: private term/],
  'text removed by a later commit': [({ commit }) => { commit('docs/x.md', 'example codename\n'); commit('docs/x.md', 'clean\n'); }, /commit 1 of 2, file 1 of 1, line 1: private term/],
  'renamed file': [({ git, commit }) => { git('mv', 'src/content/a.md', 'src/content/example-codename.md'); commit('docs/x.md', 'clean\n'); }, /private term in the file name/],
  'side branch of a merge': [({ git, commit }) => {
    git('checkout', '-q', '-b', 'side'); commit('docs/y.md', 'example codename\n'); commit('docs/y.md', 'clean\n');
    git('checkout', '-q', 'work'); commit('docs/x.md', 'clean\n'); git('merge', '-q', '--no-ff', '-m', 'Merge', 'side');
  }, /of 4, file 1 of 1, line 1: private term/],
  'text added while merging': [({ git, commit, write }) => {
    git('checkout', '-q', '-b', 'side'); commit('docs/y.md', 'clean\n');
    git('checkout', '-q', 'work'); commit('docs/x.md', 'clean\n'); git('merge', '-q', '--no-ff', '--no-commit', 'side'); write('docs/y.md', 'example codename\n'); git('add', '-A'); git('commit', '-qm', 'Merge');
  }, /line 1: private term/],
};
for (const [name, [arrange, expected]] of Object.entries(outgoing)) {
  test(`a push is refused: ${name}`, () => {
    const repo = repository(name.replace(/\W+/g, '-'));
    arrange(repo);
    repo.fails(expected);
  });
}

test('a push is refused when a deletion joins a split private term', () => {
  const repo = repository('deletion');
  repo.git('checkout', '-q', 'main');
  repo.commit('docs/x.md', 'example\nmiddle\ncodename\n');
  repo.git('checkout', '-q', '-B', 'work');
  repo.commit('docs/x.md', 'example\ncodename\n');
  repo.fails(/line 1: private term/);
});

test('a push is refused for private pull request text, and public identities pass', () => {
  const repo = repository('pull-request');
  repo.commit('docs/x.md', 'clean\n', 'Edit\n\nCo-authored-by: Claude <noreply@anthropic.com>');
  repo.commit('tests/x.test.mjs', `// someone@example.com 192.0.2.10 ${'f'.repeat(40)}\n`);
  repo.passes();
  const text = join(folder, 'private-pr.md');
  for (const [body, expected] of [['About the example codename\n', /line 1: private term/], ['Title\n\nAsk someone@example.com\n', /line 3: email address/], [' \n', /is empty/]]) {
    writeFileSync(text, body);
    repo.fails(expected, repo.check(['--outgoing', 'main', text]));
  }
});
