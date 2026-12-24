// Helps stop private details reaching this public repository and the public site.
//
//   node scripts/check-public-content.mjs
//       Scans the content the CMS and the weekly review can change. CI runs this.
//
//   PRIVATE_TERMS_FILE=/outside/repo/terms.txt node scripts/check-public-content.mjs --outgoing origin/main pr-text.md
//       Run before every push. Checks everything the push would publish: the branch
//       name, every commit's message, author and changed files (paths and complete
//       contents), and the pull request title and text.
//       CI is too late for this, because pushing is what makes a branch public.
//
// The repository and its logs are public, so a finding gives a rule and a position,
// never a file name or the matched text. Positions follow name order, the same
// order as "git show --name-only". Names that are private in themselves belong in
// the terms file (one per line), which must stay outside this repository.
// Passing is not proof: patterns cannot recognize an unlisted name, a private fact
// in ordinary words, or text inside an image. A person still reads everything
// before it is pushed.
import { execFileSync } from 'node:child_process';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { isIP } from 'node:net';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_EMAILS = new Set(['support@bigsoxstudios.com']);
// Identities that may appear as a commit author or in a "Co-authored-by" line.
const COMMIT_EMAILS = /^(?:noreply@(?:github|anthropic)\.com|(?:\d+\+)?[\w-]+(?:\[bot\])?@users\.noreply\.github\.com)$/i;

const isPrivateIPv4 = (ip) => /^(?:10\.|127\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);
// "version 1.2.3.4" is a version, unless the numbers are a private network address.
const isAddress = (ip, before) => isIP(ip) === 4 && (isPrivateIPv4(ip) || !/(?:\bv|\bversion|\brelease|\bbuild)\s*$/i.test(before));
// "A::B" is also valid IPv6, so ask for a digit, a full group or several groups.
const isAddress6 = (text) => {
  const groups = text.split(':').filter(Boolean);
  return isIP(text) === 6 && (/\d/.test(text) || groups.length > 2 || groups.some(({ length }) => length === 4));
};

// "the secret: patience" is prose. A credential is one long or mixed run of characters.
const mixesCase = (value) => value.length >= 10 && (value.match(/[a-z](?=[A-Z])|[A-Z](?=[a-z])/g) ?? []).length >= 4;
const looksSecret = (value) => value.length >= 16 || (value.length >= 6 && /\d/.test(value) && /[a-z]/i.test(value)) || mixesCase(value);

// Street addresses in any letter case. The words between the number and the street
// type must not be ordinary connecting words ("12 agents on the way").
const CLEAR_STREET = 'street|str|st|avenue|ave|road|rd|boulevard|blvd|parkway|pkwy|ln';
const VAGUE_STREET = 'lane|drive|dr|court|ct|circle|cir|trail|trl|terrace|ter|place|pl|way|cove|cv|loop|highway|hwy|square|sq|alley|aly';
const CONNECTING = /^(?:a|an|and|are|as|at|be|but|by|down|for|from|had|has|have|in|into|is|it|its|made|more|my|of|off|on|onto|or|our|out|over|people|per|that|the|their|then|these|they|this|to|up|was|we|went|were|will|with|you|your|days?|weeks?|months?|years?|hours?|minutes?|times?|percent|new|other)$/i;
const STREET = new RegExp(`(?<![\\w.#/-])(\\d{1,6})[a-z]?(?:-\\d+)?\\s+((?:[\\p{L}\\d'’.-]+\\s+){1,5}?)(${CLEAR_STREET}|${VAGUE_STREET})(?![\\p{L}\\d'’-])`, 'giu');
function isStreet([, number, middle, type]) {
  const words = middle.trim().split(/\s+/);
  if (words.some((word) => CONNECTING.test(word))) return false;
  const named = words.every((word) => /^[\p{Lu}\d]/u.test(word));
  if (named) return true;
  if (/^(?:19|20)\d\d$/.test(number)) return false;
  return new RegExp(`^(?:${CLEAR_STREET})$`, 'i').test(type) || number.length >= 3;
}

// Each rule: a name, a pattern, and an optional test that a match really counts.
const CREDENTIAL_FORMATS = [
  ['credential', /-----BEGIN [A-Z ]*PRIVATE KEY/g],
  ['credential', /\b(?:gh[pousr]_|github_pat_|sk-|re_|xox[abprs]-|AKIA|AIza)[A-Za-z0-9_-]{12,}/g],
  ['credential', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
];
const EMAIL = ['email address', /[\p{L}\p{N}._%+-]+@(?:[\p{L}\p{N}-]+\.)+(?:xn--[a-z0-9-]+|\p{L}{2,})/giu, ([email]) => !PUBLIC_EMAILS.has(email.toLowerCase())];
const RULES = [
  ...CREDENTIAL_FORMATS,
  EMAIL,
  ['credential', /\b(?:bearer|basic)\s+([A-Za-z0-9._~+/=-]{6,})/gi, ([, value]) => looksSecret(value)],
  ['credential', /\b(?:password|passcode|passwd|secret|api[ _-]?key|token)\b["']?\s*(?:[:=]|\bis\b)\s*["']?([^\s"',;]+)/gi, ([, value]) => looksSecret(value)],
  ['credential', /\b(?:password|passcode|passwd|secret|api[ _-]?key|token)["']?\s*(?:=\s*["']?|:\s*["'])[^\s"',;]{6,}/gi],
  ['IP address', /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.]*\d)/g, (match) => isAddress(match[0], match.input.slice(0, match.index))],
  ['IP address', /(?<![\w:])[0-9a-f:]*:[0-9a-f:]*:[0-9a-f:.]*(?![\w:])/gi, ([text]) => isAddress6(text.replace(/\.$/, ''))],
  ['private hostname', /\b[a-z0-9-]+\.(?:ts\.net|local|lan|internal|home\.arpa)\b/gi],
  ['private network tool', /\btailscale\b/gi],
  ['private workspace or console link', /\b(?:notion\.(?:so|com|site)|dash\.cloudflare\.com|claude\.ai|chatgpt\.com)\b/gi],
  ['staging or preview host', /\b[a-z0-9.-]*(?:staging|canary)[a-z0-9-]*\.bigsoxstudios\.com\b|\bworkers\.dev\b/gi],
  ['internal task, ticket or PR reference', /\b(?:task|ticket|PR|pull request|case)\s*#\s*\d+/gi],
  ['internal identifier', /\b[0-9a-f]{40}\b|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi],
  ['phone number', /(?<![\w.-])(?:\+?1[ .-]?)?\(?[2-9]\d{2}\)?[ .-]?[2-9]\d{2}[ .-]?\d{4}(?![\w-]|\.\d)/g],
  ['phone number', /(?<![\w.])\+\d(?:[ .-]?\d){7,14}(?!\d)/g],
  ['street address', STREET, isStreet],
  ['street address', /\bp\.?\s*o\.?\s*box\s+\d+|\b\d{2,6}\s+(?:highway|hwy|fm|ih|county road)\s+\d+/gi],
];

// Undo the usual ways of hiding text: entities and percent codes (also when nested),
// invisible characters, tags inside words, and email symbols spelled out as words.
const character = (code, fallback) => (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : fallback);
const ENTITIES = { commat: '@', period: '.', colon: ':', amp: '&', nbsp: ' ', hyphen: '-', dash: '-', lowbar: '_', plus: '+', sol: '/', num: '#' };
function decode(text) {
  for (let round = 0; round < 6; round++) {
    const next = text
      .replace(/&#x([0-9a-f]{1,6});?/gi, (all, code) => character(parseInt(code, 16), all))
      .replace(/&#(\d{1,7});?/g, (all, code) => character(Number(code), all))
      .replace(/&([a-z]+);/gi, (all, name) => ENTITIES[name.toLowerCase()] ?? all)
      .replace(/%([2-7][0-9a-f])/gi, (all, code) => character(parseInt(code, 16), all))
      .replace(/\\u([0-9a-f]{4})/gi, (all, code) => character(parseInt(code, 16), all));
    if (next === text) break;
    text = next;
  }
  return text.normalize('NFKC').replace(/[\p{Cf}\u034f]/gu, '').replace(/[\u3002\uff61]/g, '.');
}
function reveal(line) {
  const text = decode(line);
  const joined = text
    .replace(/\s*[[({<]\s*at\s*[\])}>]\s*/gi, '@')
    .replace(/\s*[[({<]\s*dot\s*[\])}>]\s*/gi, '.')
    .replace(/([\p{L}\p{N}._+-]+)\s+at\s+([\p{L}\p{N}-]+(?:\s+dot\s+[\p{L}\p{N}-]+)+)/giu, (_, name, host) => `${name}@${host.replace(/\s+dot\s+/gi, '.')}`)
    .replace(/<[^>]*>/g, '');
  return joined === text ? [text] : [text, joined];
}

const letters = (text) => text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
export const parseTerms = (text) => [...new Set(text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))]
  .map((term) => ({ term: term.toLowerCase(), compact: letters(term) }))
  .filter(({ compact }) => compact);

// Long terms also match when split by spaces, punctuation or line breaks. Short
// ones must appear as whole words, or "Al" would match "also".
function findTerms(text, terms) {
  const lines = text.split('\n').map((line) => reveal(line).at(-1));
  const compactLines = lines.map(letters);
  const compact = compactLines.join('');
  const found = new Set();
  for (const { term, compact: wanted } of terms) {
    if (wanted.length < 5) {
      const word = new RegExp(`(?<![\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu');
      lines.forEach((line, index) => word.test(line) && found.add(index + 1));
      continue;
    }
    for (let at = compact.indexOf(wanted); at >= 0; at = compact.indexOf(wanted, at + 1)) {
      let line = 0;
      for (let end = compactLines[0].length; end <= at; end += compactLines[line].length) line++;
      found.add(line + 1);
    }
  }
  return [...found].map((line) => ({ line, rule: 'private term' }));
}

export function findPrivateDetails(text, terms = [], rules = RULES) {
  const findings = new Map();
  const add = ({ line, rule }) => findings.set(`${line} ${rule}`, { line, rule });
  text.split('\n').forEach((line, index) => {
    for (const view of new Set([line, ...reveal(line)])) {
      for (const [rule, pattern, counts = () => true] of rules) {
        if ([...view.matchAll(pattern)].some(counts)) add({ line: index + 1, rule });
      }
    }
  });
  if (terms.length) findTerms(text, terms).forEach(add);
  return [...findings.values()].sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

// Source code needs things that content never does. Only code files get these
// exceptions: names and addresses reserved for documentation, this machine's own
// address (127.0.0.x), 555-01xx phone numbers, no-reply addresses, hexadecimal IDs,
// and the task and PR numbers in code history. Street addresses are left out because
// code reads like them too often. Paths are always held to the full rules.
const isCode = (path) => /^(?:tests|scripts|acceptance|mail-desk|members-portal-(?:staging|production)|membership|membership-notify|owner-canary|owner-launchpad|portal)\/|^src\/(?:components|layouts|lib|pages|styles)\/|^src\/content\.config\.ts$|^\.github\/workflows\/|^public\/admin\/|^[^/]+\.(?:json|mjs|js|toml)$/.test(path)
  && !/\.(?:md|mdx|txt|svg)$/i.test(path);
export const withoutReservedExamples = (text) => text
  .replace(/\bnoreply@(?:github|anthropic)\.com\b(?!\.[a-z])/gi, 'EXAMPLE')
  .replace(/[\w.%+-]+@(?:[\w-]+\.)*(?:example(?:\.(?:com|net|org|test|invalid))?|test|invalid)\b(?!\.[a-z])/gi, 'EXAMPLE')
  .replace(/\b(?:127\.0\.0|192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}\b/g, 'EXAMPLE')
  .replace(/\b2001:db8:[0-9a-f:]*/gi, 'EXAMPLE')
  .replace(/(?:\+?1[ .-]?)?\(?\b[2-9]\d{2}\)?[ .-]?555[ .-]?01\d{2}\b/g, 'EXAMPLE');
// In code, "token = value" is usually an assignment. Known credential formats and
// quoted values that look random are still reported.
const CODE_RULES = [
  ...RULES.filter(([rule]) => !['credential', 'internal identifier', 'internal task, ticket or PR reference', 'street address'].includes(rule)),
  ...CREDENTIAL_FORMATS,
  ['credential', /\b(?:bearer|basic)\s+([A-Za-z0-9._~+/=-]{16,})/gi, ([, value]) => /\d/.test(value)],
  ['credential', /(?:password|passwd|secret|api_?key|token)["']?\s*[:=]\s*["']([^\s"']{12,})["']/gi, ([, value]) => /\d/.test(value) && looksSecret(value)],
];
export function checkText(path, text, terms = []) {
  if (isCode(path)) return findPrivateDetails(withoutReservedExamples(text), terms, CODE_RULES);
  // Drawing coordinates in an SVG look like phone numbers, so leave only those out.
  const readable = /\.svg$/i.test(path) ? text.replace(/\s(?:d|points|transform|viewBox|values|keyTimes|keySplines)="[^"]*"/g, ' ') : text;
  return findPrivateDetails(readable, terms);
}

// Separators in a path can split a term, so check it as written and as words.
export const checkPath = (path, terms = []) =>
  [...new Set([path, path.replace(/[-_/]+/g, ' ')].flatMap((view) => findPrivateDetails(view, terms)).map(({ rule }) => `${rule} in the file name`))];

const isBinary = (bytes) => bytes.includes(0) || !Buffer.from(bytes.toString('utf8')).equals(bytes);
export function checkBinary(bytes, terms = []) {
  const runs = (bytes.toString('latin1').match(/[\x20-\x7e]{8,}/g) ?? []).join('\n');
  const problems = findPrivateDetails(runs, terms, [...CREDENTIAL_FORMATS, EMAIL]).map(({ rule }) => `${rule} inside the asset`);
  if (/Exif\0\0|http:\/\/ns\.adobe\.com\/xap|eXIf|EXIF/.test(bytes.toString('latin1'))) problems.push('asset carries metadata, which can include a location; remove it');
  return [...new Set(problems)];
}

// Problems in one file, described without its name or text.
export function checkFile(path, bytes, terms = []) {
  if (isBinary(bytes)) return [...checkPath(path, terms), ...checkBinary(bytes, terms)];
  const text = bytes.toString('utf8');
  const problems = checkText(path, text, terms).map(({ line, rule }) => `line ${line}: ${rule}`);
  if (/^src\/(?:content|data)\/.*\.json$/i.test(path)) {
    // Report this here: a later build error would print the text around the mistake.
    try { JSON.parse(text); } catch { problems.push('it is not valid JSON'); }
  }
  return [...checkPath(path, terms), ...problems];
}

async function scanContent(root, terms) {
  const problems = [];
  const files = [];
  for (const folder of ['src/content', 'src/data']) {
    for (const item of await readdir(resolve(root, folder), { recursive: true, withFileTypes: true })) {
      if (!item.isDirectory() && item.name !== '.gitkeep') files.push(resolve(item.parentPath, item.name));
    }
  }
  files.sort();
  for (const [index, file] of files.entries()) {
    const path = file.slice(root.length).split(sep).join('/');
    for (const problem of checkFile(path, await readFile(file), terms)) problems.push(`content file ${index + 1} of ${files.length}, ${problem}`);
  }
  return { problems, scanned: files.length };
}

function scanOutgoing(root, base, prText, terms) {
  const git = (...args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  const problems = [];
  for (const problem of checkPath(git('rev-parse', '--abbrev-ref', 'HEAD').toString().trim(), terms)) problems.push(`branch name: ${problem.replace(' in the file name', '')}`);
  // Every commit is public, not only the final state, so check each one. A merge is
  // compared with its first parent; the commits it brings in are checked themselves.
  const commits = git('rev-list', '--reverse', `${base}..HEAD`).toString().split('\n').filter(Boolean);
  let assets = 0;
  commits.forEach((commit, index) => {
    const where = `commit ${index + 1} of ${commits.length}`;
    const [emails, ...message] = git('show', '-s', '--format=%ae %ce%n%an%n%cn%n%B', commit).toString().split('\n');
    if (emails.split(' ').some((email) => !COMMIT_EMAILS.test(email) && !PUBLIC_EMAILS.has(email))) problems.push(`${where}: author or committer email is not a public address`);
    const credited = message.map((line) => line.replace(/^(Co-authored-by: .*)<([^<>\s]+)>\s*$/i, (all, name, email) => (COMMIT_EMAILS.test(email) ? name : all)));
    for (const rule of new Set(findPrivateDetails(credited.join('\n'), terms).map((finding) => finding.rule))) problems.push(`${where}: ${rule} in the commit message or author name`);
    const parent = git('rev-list', '--parents', '-n', '1', commit).toString().trim().split(' ')[1];
    const files = git('diff', '--name-only', '-z', '--no-renames', '--diff-filter=d', parent, commit).toString().split('\0').filter(Boolean);
    files.forEach((path, position) => {
      // The complete file, not only added lines: a deletion can join a split term.
      const bytes = git('show', `${commit}:${path}`);
      if (isBinary(bytes) || /\.svg$/i.test(path)) assets++;
      for (const problem of checkFile(path, bytes, terms)) problems.push(`${where}, file ${position + 1} of ${files.length}, ${problem}`);
    });
  });
  for (const { line, rule } of findPrivateDetails(prText, terms)) problems.push(`pull request text, line ${line}: ${rule}`);
  return { problems: [...new Set(problems)], commits: commits.length, assets };
}

class Stop extends Error {}
async function readInput(path, what) {
  try { return await readFile(path, 'utf8'); } catch { throw new Stop(`${what} could not be read`); }
}

async function main(args) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const termsFile = process.env.PRIVATE_TERMS_FILE;
  const outgoing = args[0] === '--outgoing';
  if (args.length && !(outgoing && args.length === 3)) throw new Stop('use no arguments, or --outgoing <base> <pull request title and text file>');
  let terms = [];
  if (termsFile) {
    terms = parseTerms(await readInput(termsFile, 'the private terms file'));
    if ((await realpath(termsFile)).startsWith(await realpath(root))) throw new Stop('the private terms file must be kept outside this repository');
  }
  if (outgoing && !terms.length) throw new Stop('a push check needs PRIVATE_TERMS_FILE, with at least one term');
  const { problems, scanned } = await scanContent(root, terms);
  let summary = `${scanned} content files`;
  if (outgoing) {
    const prText = await readInput(args[2], 'the pull request text file');
    if (!prText.trim()) throw new Stop('the pull request text file is empty');
    const result = scanOutgoing(root, args[1], prText, terms);
    if (!result.commits) throw new Stop('there are no outgoing commits to check');
    problems.push(...result.problems);
    summary += `, ${result.commits} commits, ${result.assets} assets to look at by eye`;
  }
  problems.forEach((problem) => console.error(problem));
  console.log(`Public content check: ${summary}, ${problems.length} findings${terms.length ? '' : ' (no private terms list supplied)'}`);
  if (problems.length || scanned === 0) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Unexpected errors can contain paths or file text, so they are not printed.
  await main(process.argv.slice(2)).catch((error) => {
    console.error(`Public content check stopped: ${error instanceof Stop ? error.message : 'unexpected error'}`);
    process.exitCode = 1;
  });
}
