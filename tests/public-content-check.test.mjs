import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { checkBinary, checkFile, checkPath, checkText, findPrivateDetails, kindOf, parseTerms, withoutReservedExamples } from '../scripts/check-public-content.mjs';

// Everything here is invented. "~" is removed at run time, so that this file does not
// itself contain the formats the check looks for.
const x = (text) => text.replaceAll('~', '');
const HIDDEN = x('users.nore~ply.github~.com');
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
    'Bearer~ abcdefghijklmnop', 'token~: abcdefghijklmnop', 'secret~=abcdefghijklmnop', 'password~="sunshine"', 'password~=sunshine', 'token~: AbCdEfGhIjKl', 'Authorization: Basic~ abcdefghijklmnop=='],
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
  for (const path of ['tests/a.test.mjs', 'scripts/a.mjs', 'src/lib/a.ts', 'src/pages/a.astro', 'owner-canary/tests/baseline-approved.json', '.github/workflows/a.yml', 'package-lock.json', 'mail-desk/wrangler.toml']) {
    assert.deepEqual(checkText(path, `${samples} ${codeOnly}`), [], path);
    for (const real of ['someone~@~real-looking.org', '10~.0~.0.5', '512-867-53~09', `ghp~_${run}`, `token = '${run}'`, 'a.work~ers.dev'].map(x)) assert.ok(checkText(path, real).length, `${path}: ${real}`);
  }
  for (const path of ['docs/a.md', 'src/content/a.md', 'src/data/a.json', 'public/a.svg', 'README.md', 'tests/README.md', 'notes.txt', 'new-folder/a.mjs', 'data.csv', '.github/a.yml', 'src/data/a.csv', '.env']) {
    const found = names(checkText(path, `${samples} ${codeOnly}`).map(({ rule }) => rule));
    for (const rule of ['email address', 'IP address', 'phone number', 'internal identifier', 'internal task, ticket or PR reference']) assert.ok(found.includes(rule), `${path}: ${rule}`);
  }
  assert.match(withoutReservedExamples(x('someone~@~example.com.evil.org')), /evil/);
});

test('exceptions follow the file format, not only the folder', () => {
  for (const [kind, paths] of Object.entries({
    source: ['tests/a.test.mjs', 'mail-desk/src/a.mjs', 'mail-desk/migrations/a.sql', 'astro.config.mjs', 'src/content.config.ts', 'public/admin/index.html'],
    config: ['package.json', 'mail-desk/wrangler.test.toml', '.github/workflows/validate.yml', 'owner-canary/tests/baseline.json'],
    sample: ['tests/a.csv', 'tests/a.yml', 'scripts/a.yaml', 'mail-desk/test/a.eml', 'owner-canary/tests/a.json', 'portal/a.unknown', 'public/admin/config.yml'],
    content: ['tests/README.md', 'tests/a.txt', 'tests/a.svg', 'src/data/a.json', 'src/content/a.md', 'docs/a.csv', 'a.yml', '.env'],
  })) for (const path of paths) assert.equal(kindOf(path), kind, path);
  // A sample file may use reserved addresses, and nothing else that code may hold.
  for (const path of ['tests/a.csv', 'tests/a.yml', 'mail-desk/test/a.json']) {
    assert.deepEqual(checkText(path, 'someone@example.com,192.0.2.10'), [], path);
    for (const text of ['f'.repeat(40), 'Task~ #28', '123 Example Street'].map(x)) assert.ok(checkText(path, text).length, `${path}: ${text}`);
  }
  for (const path of ['src/pages/a.astro', 'public/admin/index.html']) assert.ok(checkText(path, "<p title='123 Example Street'>x</p>").length, path);
});

const isCredential = (path, text) => checkText(path, x(text)).some(({ rule }) => rule === 'credential');
test('a credential made only of letters is reported in data files and in code', () => {
  for (const path of ['tests/a.csv', 'tests/a.yml', 'mail-desk/a.yaml', 'tests/a.json', 'docs/a.yml', 'src/data/a.json', '.github/workflows/a.yml', 'mail-desk/wrangler.toml', '.env', 'acceptance/a.sh', 'tests/a.unknown']) {
    for (const text of ['password~="sunshine"', 'password~: sunshine', 'api_token~: abcdefghijkl', '"client_secret"~: "abcdefghijkl"', "pass~word: 'correct horse battery'", 'token~,abcdefghijklmnopq', 'Bearer~ abcdefghijklmnop']) assert.ok(isCredential(path, text), `${path}: ${text}`);
  }
  assert.ok(isCredential('tests/a.xml', '<password~>sunshine</password>'));
  for (const path of ['scripts/a.mjs', 'src/lib/a.ts', 'src/pages/a.astro', 'tests/a.test.mjs', 'mail-desk/src/a.mjs']) {
    for (const text of ['const password~ = "sunshine";', "const API_TOKEN~ = 'abcdefghijkl';", '{ "apiKey"~: "abcdefghijkl" }', "const authToken~: string = 'abcdefghijkl'", "env['CLIENT_SECRET']~ = 'abcdefghijkl'", 'secret~ ??= `abcdefghijkl`', "if (password~ === 'sunshine')",
      "headers = { authorization: 'Bearer~ abcdefgh' }", "set('Authorization', 'Basic~ abcdefgh')", 'curl -H "Authorization: Bearer~ abcdefgh"', '// the password~ is hunter22', '// token~: abcdefghijklmnop',
      // A stand-in word must be separate, so it cannot sit inside a longer value.
      "token~ = 'syntheticabcdefgh'", "token~ = 'abcdsynthetic-efgh'", "password~ = 'contested'"]) assert.ok(isCredential(path, text), `${path}: ${text}`);
  }
});

test('ordinary code and data are not credentials', () => {
  for (const text of ["typeof token === 'string' && token.length > 20", 'const token = await sign(body);', 'token: env.API_TOKEN,', 'headers = { authorization: `Bearer ${token}` }', "password: 'password'", '<input type="password" name="password" autocomplete="current-password">',
    'const secret = crypto.randomUUID();', "message: 'Enter your password to continue'", '// The token is checked before the body is read.', '// Our secret is preparation.', "title: 'Basic information'", "import tokens from './tokens.mjs';", "throw new Error('Bearer token missing')"]) {
    for (const path of ['scripts/a.mjs', 'src/pages/a.astro', 'tests/a.test.mjs']) assert.ok(!isCredential(path, text), `${path}: ${text}`);
  }
  for (const text of ['token: ${{ secrets.GITHUB_TOKEN }}', 'password: $DB_PASSWORD', 'secret: true', '"js-tokens": "^4.0.0"', 'name,email,token', 'password: required']) assert.ok(!isCredential('.github/workflows/a.yml', text), text);
  // Only a test may hold a stand-in, and known formats are reported even there.
  for (const text of ["token: 'synthetic-token'", "RESEND_API_KEY: 'offline-placeholder-only'", "'Bearer fixture-value-only'"]) assert.ok(!isCredential('tests/a.test.mjs', text), text);
  assert.ok(isCredential('scripts/a.mjs', "token~: 'synthetic-token'"));
  assert.ok(isCredential('tests/a.test.mjs', `key = 'ghp~_synthetic-${run}'`));
});

test('a credential under a column header is reported on its own line', () => {
  const lines = (path, text) => checkText(path, x(text)).filter(({ rule }) => rule === 'credential').map(({ line }) => line);
  for (const [text, expected] of [
    ['user,password~\nalpha,marmalademarmalade\n', [2]],
    ['user,token~\nalpha,marmalademarmalade\n', [2]],
    ['user,password~\r\nalpha,sunshine\r\nbeta,\r\ngamma,moonlight\r\n', [2, 4]],
    ['"user","password~"\n"alpha","sun,shine"\n', [2]],
    ['user,password~\nalpha,"sun""shine"\n', [2]],
    ['note,password~\n"a ""b"", c",sunshine\n', [2]],
    ['note,password~\n"two\nlines",sunshine\n', [3]],
    ['password~,user,API Token~,city\nsunshine,alpha,,Springfield\n,beta,abcdefgh,Springfield\n', [2, 3]],
    ['\ufeffuser;clientSecret~\nalpha;sunshine\n', [2]],
    ['user\tPassword~ (temporary)\nalpha\tsunshine\n', [2]],
    ['user|access_key~\nalpha|sunshine\n', [2]],
    ['Account list\n# note\n\nuser,password~\nalpha,sunshine\n', [5]],
    ['password~\nsunshine\n', [2]],
    ['user,password~\n"alpha,sunshine\n', [2]],
    ['user,password~\nalpha,correct horse battery\n', [2]],
  ]) for (const path of ['tests/a.csv', 'docs/a.tsv', 'data.CSV']) assert.deepEqual(lines(path, text), expected, JSON.stringify(text));
  for (const text of [
    'name,city\nalpha,Springfield\n', 'name,token_count,password_reset_on\nalpha,1000000,2026-10-23\n', 'user,password~\nalpha,\nbeta,n/a\n', 'user,password~\nalpha,********\nbeta,expired\ngamma,not set\ndelta,2026-10-23\n',
    'user,password~\nalpha,${ALPHA_PASSWORD}\nbeta,required\n', 'field,description\npassword~,Shown once\nusername,The name used to sign in\n', 'title,notes\nHome Lab,"The token, a paper ticket, was lost"\n', 'user,email,password~\nalpha,someone@example.com,\n', '',
  ]) assert.deepEqual(lines('tests/a.csv', text), [], JSON.stringify(text));
  assert.deepEqual(checkText('tests/a.csv', 'user,email,token\nalpha,someone@example.com,someone@example.com\n'), [], 'reserved examples stay allowed');
});

test('a private term is never excepted', () => {
  const terms = parseTerms('Example Codename\nZed');
  const term = (path, text) => checkText(path, text, terms).some(({ rule }) => rule === 'private term');
  for (const text of ['examplecodename@example.com', `1+example-codename@${HIDDEN}`, 'zed@example.test', '<a title="example codename">x</a>', '<!-- Zed -->', '<b data-x="zed"/>', 'example <b>code</b>name']) {
    for (const path of ['tests/a.test.mjs', 'tests/a.csv', 'package.json', 'docs/a.md', 'public/a.svg']) assert.ok(term(path, text), `${path}: ${text}`);
  }
  for (const attribute of ['d', 'points', 'transform', 'viewBox', 'values', 'keyTimes']) assert.ok(term('public/a.svg', `<svg><path ${attribute}="example codename"/></svg>`), attribute);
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
  for (const drawing of ['viewBox="0 0 512 512"', 'd="M0 512 555 4~100 l512-867-~5309 2z"', "d='M.5.5\n10.1.2a1 1 0 01-1 1Z'", 'points="512,867 530,5309"', 'transform="translate(512 867) rotate(-45 5309 1)"', 'values="0;512 867 5~309;1"']) {
    assert.equal(svg(x(`<svg><path ${drawing}/></svg>`)), '', drawing);
  }
  for (const [value, expected] of [['someone@example.com', /email address/], ['512-867-~5309', /phone number/], ['5128675~309', /phone number/], ['123 Example Street', /street address/], ['10~.0~.0.5', /IP address/], ['password~=sunshine', /credential/], ['M0 0 someone@example.com', /email address/]]) {
    for (const attribute of ['d', 'points', 'transform', 'viewBox', 'keyTimes']) {
      assert.match(svg(x(`<svg><path ${attribute}="${value}"/></svg>`)), expected, `${attribute}: ${value}`);
      assert.match(svg(x(`<svg><path ${attribute}='${value}'/></svg>`)), expected, `${attribute}: ${value}`);
    }
  }
  assert.match(svg(x(`<svg><path d="${'M1.5 1.5'.repeat(20000)} 512-867-~5309"/></svg>`)), /phone number/, 'a long invalid path is checked quickly');
  assert.match(svg('<svg><path d="M0 0\n1 1"/>\n<text>someone@example.com</text></svg>'), /line 3: email address/, 'line numbers stay right');
  assert.match(svg('<svg title="5125550100"/>'), /phone number/);
  assert.deepEqual(checkBinary(Buffer.from([1, 0, 3])), []);
  assert.match(names(checkBinary(Buffer.from('\0\xff\xe1Exif\0\0', 'latin1'))), /metadata/);
  assert.match(names(checkFile('public/a.bin', Buffer.from('\0by someone@example.com\0'))), /email address inside the asset/);
  assert.match(names(checkBinary(Buffer.from('\0by example codename\0'), parseTerms('example codename'))), /private term/);
  const asset = (text, terms) => names(checkFile('public/a.png', Buffer.from(`\0\xff\0${text}\0\xfe`, 'latin1'), terms));
  for (const [text, expected] of [['call 512-555-0100', /phone number/], ['at 123 Example Street', /street address/], ['on 192.168~.1.20', /private IP address/], ['password~=sunshine', /credential/], ['Bearer~ abcdefghijklmnop', /credential/], ['box.sample.ts~.net', /private hostname/]]) {
    assert.match(asset(x(text)), expected, text);
    assert.match(asset([...x(text)].join('\0')), expected, `wide: ${text}`);
  }
  const short = parseTerms('Zed\nQi');
  for (const text of ['Zed', 'zed', 'by Zed!', 'made by Qi']) assert.match(asset(text, short), /private term inside the asset/, text);
  assert.equal(asset('Zedland and Qixx', short), '');
  assert.equal(asset(x('Adobe ImageReady 5.6.0~.1, sRGB IEC61966-2.1, 2026:10:23 10:30:45'), short), '', 'ordinary image notes');
  assert.match(names(checkFile('src/data/a.json', Buffer.from('{"a": oops}'))), /not valid JSON/);
});

// A complete one-pixel PNG with correct checksums, holding the given text chunks.
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), Buffer.from(data)]);
  const size = Buffer.alloc(4), sum = Buffer.alloc(4);
  size.writeUInt32BE(body.length - 4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
};
const png = (...notes) => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]), ...notes, chunk('IDAT', deflateSync(Buffer.alloc(2))), chunk('IEND', [])]);
const comment = (text) => chunk('tEXt', Buffer.from(`Comment\0${x(text)}`, 'latin1'));

test('notes in a valid PNG are read up to their own end', () => {
  const check = (...notes) => names(checkFile('public/a.png', png(...notes), parseTerms('Zed')));
  const phone = comment('512-867-~5309');
  assert.equal(String.fromCharCode(phone.at(-4)), 'm', 'the checksum starts with a letter, as in the reported file');
  assert.match(check(phone), /phone number inside the asset/);
  assert.match(check(comment('A blue square'), phone), /phone number inside the asset/, 'a later note');
  assert.match(check(chunk('iTXt', Buffer.from(x('Comment\0\0\0\0\x00512-867-~5309')))), /phone number inside the asset/);
  // Whatever byte the checksum starts with, the result is the same.
  for (let last = 10; last < 100; last++) {
    assert.match(check(comment(`on 192.168~.1.${last}`)), /private IP address/);
    assert.match(check(comment(`${last} by Zed`)), /private term/);
  }
  for (const notes of [[], [comment('A blue square')], [comment('Made on 2026-10-23, version 5.6.0~.1')], [chunk('iTXt', Buffer.from('Title\0\0\0\0\0Ñandú logo'))]]) assert.equal(check(...notes), '');
  // A broken length must not stop the check, or hide text the general scan can read.
  const broken = png(comment('call 512-555-0100 now'));
  broken.writeUInt32BE(0xffffffff, 33);
  assert.match(names(checkBinary(broken)), /phone number/);
  assert.deepEqual(checkBinary(png().subarray(0, 40)), []);
});

// The command itself, in throwaway repositories. Each private sample carries a word
// from ECHO, so any repeated name, value or path is caught.
const ECHO = /codename|someone|192\.0\.2|terms\.txt|content-check-|zebra|sunshine|marmalade|abcdef|512-|\.md\b|\.svg\b|\.jpg\b|\.png\b|\.csv\b/i;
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
  'email in a commit message': [({ commit }) => commit('docs/x.md', 'clean\n', 'Ask someone@example.com'), /email address in the commit message, author or co-author/],
  'address in a commit message': [({ commit }) => commit('docs/x.md', 'clean\n', 'Moved to 123 zebra street'), /street address in the commit message, author or co-author/],
  'email in an SVG': [({ commit }) => commit('public/x.svg', '<svg><text>someone@example.com</text></svg>'), /line 1: email address/],
  'email inside a binary asset': [({ commit }) => commit('public/x.jpg', Buffer.from('\0 by someone@example.com \0', 'latin1')), /email address inside the asset/],
  'photo metadata': [({ commit }) => commit('public/x.jpg', Buffer.from('\0\xff\xe1Exif\0\0', 'latin1')), /metadata/],
  'unknown file type': [({ commit }) => commit('zebra/x.zebra', 'someone@example.com\n'), /line 1: email address/],
  'private author email': [({ commit }) => commit('docs/x.md', 'clean\n', 'Edit', '--author=Studio <someone@example.com>'), /not a public address/],
  'private author name': [({ commit }) => commit('docs/x.md', 'clean\n', 'Edit', '--author=Example Codename <noreply@github.com>'), /private term in the commit message, author or co-author/],
  'term in an allowed author email': [({ commit }) => commit('docs/x.md', 'clean\n', 'Edit', `--author=Studio <examplecodename@${HIDDEN}>`), /private term in the commit message, author or co-author/],
  'term in an allowed committer email': [({ commit, git }) => { commit('docs/x.md', 'clean\n'); git('-c', `user.email=12+example-codename@${HIDDEN}`, 'commit', '-q', '--amend', '--no-edit'); }, /private term in the commit message, author or co-author/],
  'term in an allowed co-author email': [({ commit }) => commit('docs/x.md', 'clean\n', `Edit\n\nCo-authored-by: Studio <examplecodename@${HIDDEN}>`), /private term in the commit message, author or co-author/],
  'password in a CSV file': [({ commit }) => commit('tests/zebra.csv', x('user,password~="sunshine"\n')), /line 1: credential/],
  'password under a CSV header': [({ commit }) => commit('tests/zebra.csv', x('user,password~\nalpha,marmalademarmalade\n')), /file 1 of 1, line 2: credential/],
  'token under a CSV header': [({ commit }) => commit('tests/zebra.csv', x('user,token~\nalpha,marmalademarmalade\n')), /file 1 of 1, line 2: credential/],
  'phone number in a valid PNG comment': [({ commit }) => commit('public/zebra.png', png(comment('512-867-~5309'))), /file 1 of 1, phone number inside the asset/],
  'password in a YAML file': [({ commit }) => commit('tests/zebra.yml', x('a: 1\npassword~: sunshine\n')), /line 2: credential/],
  'password in code': [({ commit }) => commit('scripts/zebra.mjs', x('const password~ = "sunshine";\n')), /line 1: credential/],
  'bearer value in code': [({ commit }) => commit('src/lib/zebra.ts', x("const a = 'Bearer~ abcdefghijkl';\n")), /line 1: credential/],
  'email in an SVG drawing attribute': [({ commit }) => commit('public/x.svg', '<svg><path d="someone@example.com"/></svg>'), /line 1: email address/],
  'phone number inside a binary asset': [({ commit }) => commit('public/x.jpg', Buffer.from('\0\xff call 512-555-0100 \0', 'latin1')), /phone number inside the asset/],
  'private co-author': [({ commit }) => commit('docs/x.md', 'clean\n', 'Edit\n\nCo-authored-by: A <someone@example.com>'), /email address in the commit message, author or co-author/],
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
