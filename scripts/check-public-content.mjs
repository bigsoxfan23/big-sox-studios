// Helps stop private details reaching this public repository and the public site.
//
//   node scripts/check-public-content.mjs
//       Scans the content the CMS and the weekly review can change. CI runs this.
//
//   PRIVATE_TERMS_FILE=/outside/repo/terms.txt node scripts/check-public-content.mjs --outgoing origin/main [pr-text.md]
//       Run before every push. Also scans what the push would publish: added lines,
//       file paths, commit messages and authors, new assets, and the pull request text.
//       CI is too late for this, because pushing is what makes a branch public.
//
// The repository and its logs are public, so a finding names a rule and a place,
// never the matched text. Names that are private in themselves belong in the terms
// file (one per line), which must stay outside this repository.
// Passing is not proof: patterns cannot recognize an unlisted name or a private
// fact in ordinary words. A person still reads everything before it is pushed.
import { execFileSync } from 'node:child_process';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { isIP } from 'node:net';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_EMAILS = new Set(['support@bigsoxstudios.com']);
const COMMIT_EMAILS = /^(?:noreply@(?:github|anthropic)\.com|(?:\d+\+)?[\w-]+(?:\[bot\])?@users\.noreply\.github\.com)$/i;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
const STREET = 'street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|circle|cir|trail|trl|parkway|pkwy|terrace|ter|place|pl|way|cove|cv|loop|highway|hwy';

const isPrivateIPv4 = (ip) => /^(?:10\.|127\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);
// "version 1.2.3.4" is a version, unless the numbers are a private network address.
const isAddress = (ip, before) => isIP(ip) === 4 && (isPrivateIPv4(ip) || !/(?:\bv|\bversion|\brelease|\bbuild)\s*$/i.test(before));
// "the secret: patience" is prose. A credential is one long or mixed run of characters.
const looksSecret = (value) => value.length >= 20 || (value.length >= 6 && /\d/.test(value) && /[a-z]/i.test(value));

// Formats that are never acceptable anywhere in the repository.
const CREDENTIALS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY/g],
  [/\b(?:gh[pousr]_|github_pat_|sk-|re_|xox[abprs]-|AKIA|AIza)[A-Za-z0-9_-]{12,}/g],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
].map(([pattern]) => ['credential', pattern]);

const CONTENT_RULES = [
  ...CREDENTIALS,
  ['credential', /\bbearer\s+([A-Za-z0-9._~+/=-]{6,})/gi, ([, value]) => looksSecret(value)],
  ['credential', /\b(?:password|passcode|passwd|secret|api[ _-]?key|token)\b["']?\s*(?:[:=]|\bis\b)\s*["']?([^\s"',;]+)/gi, ([, value]) => looksSecret(value)],
  ['IP address', /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.]*\d)/g, (match) => isAddress(match[0], match.input.slice(0, match.index))],
  ['IP address', /(?<![\w:])[0-9a-f:]*:[0-9a-f:]*:[0-9a-f:.]*(?![\w:])/gi, ([text]) => isIP(text.replace(/\.$/, '')) === 6 && /\d/.test(text)],
  ['private hostname', /\b[a-z0-9-]+\.(?:ts\.net|local|lan|internal|home\.arpa)\b/gi],
  ['private network tool', /\btailscale\b/gi],
  ['private workspace or console link', /\b(?:notion\.(?:so|com|site)|dash\.cloudflare\.com|claude\.ai|chatgpt\.com)\b/gi],
  ['staging or preview host', /\b[a-z0-9.-]*(?:staging|canary)[a-z0-9-]*\.bigsoxstudios\.com\b|\bworkers\.dev\b/gi],
  ['internal task, ticket or PR reference', /\b(?:task|ticket|PR|pull request|case)\s*#\s*\d+/gi],
  ['internal identifier', /\b[0-9a-f]{40}\b|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi],
  ['phone number', /(?<![\w.-])(?:\+?1[ .-]?)?\(?[2-9]\d{2}\)?[ .-]?[2-9]\d{2}[ .-]?\d{4}(?![\w-]|\.\d)/g],
  ['phone number', /(?<![\w.])\+\d(?:[ .-]?\d){7,14}(?!\d)/g],
  ['street address', new RegExp(`\\b\\d{1,6}\\s+(?:[NSEW]\\.?\\s+)?(?:[A-Z][\\w'’]*\\s+){1,4}(?:${STREET.replace(/\w+/g, (word) => word[0].toUpperCase() + word.slice(1))})\\b(?!\\s+[a-z]+ing\\b)`, 'g')],
  ['email address', EMAIL, ([email]) => !PUBLIC_EMAILS.has(email.toLowerCase())],
];

// Undo the usual ways of hiding text: entities, percent codes, invisible characters
// and "name at example dot com".
function reveal(line) {
  const named = { commat: '@', period: '.', colon: ':', amp: '&', nbsp: ' ', hyphen: '-', lowbar: '_' };
  const text = line
    .replace(/&#x([0-9a-f]{1,6});?/gi, (all, code) => character(parseInt(code, 16), all))
    .replace(/&#(\d{1,7});?/g, (all, code) => character(Number(code), all))
    .replace(/&([a-z]+);/gi, (all, name) => named[name.toLowerCase()] ?? all)
    .replace(/%([2-7][0-9a-f])/gi, (all, code) => character(parseInt(code, 16), all))
    .replace(/\\u([0-9a-f]{4})/gi, (all, code) => character(parseInt(code, 16), all))
    .normalize('NFKC')
    .replace(/[\p{Cf}\u034f]/gu, '');
  const joined = text
    .replace(/\s*[[({<]\s*at\s*[\])}>]\s*/gi, '@')
    .replace(/\s*[[({<]\s*dot\s*[\])}>]\s*/gi, '.')
    .replace(/\b([\w.+-]+)\s+at\s+([\w-]+(?:\s+dot\s+[\w-]+)+)\b/gi, (_, name, host) => `${name}@${host.replace(/\s+dot\s+/gi, '.')}`)
    .replace(/<[^>]*>/g, '');
  return joined === text ? [text] : [text, joined];
}
const character = (code, fallback) => (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : fallback);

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

export function findPrivateDetails(text, terms = [], rules = CONTENT_RULES) {
  const findings = new Map();
  const add = ({ line, rule }) => findings.set(`${line} ${rule}`, { line, rule });
  text.split('\n').forEach((line, index) => {
    for (const view of new Set([line, ...reveal(line)])) {
      for (const [rule, pattern, isPrivate = () => true] of rules) {
        if ([...view.matchAll(pattern)].some(isPrivate)) add({ line: index + 1, rule });
      }
    }
  });
  if (terms.length) findTerms(text, terms).forEach(add);
  return [...findings.values()].sort((a, b) => a.line - b.line);
}

// A path is printed only when the path itself is clean.
export const safeName = (path, position, terms = []) =>
  /^[\w./[\]-]+$/.test(path) && !findPrivateDetails(path.replace(/[-_/]+/g, ' '), terms).length && !findPrivateDetails(path, terms).length
    ? path
    : `file ${position} (name hidden)`;

const ASSET = /\.(?:png|jpe?g|webp|gif|avif|ico|pdf|svg|mp4|mov|webm|mp3|woff2?|zip)$/i;
const isContent = (path) => /^src\/(?:content|data)\//.test(path);

export function checkPath(path, terms) {
  const spaced = path.replace(/[-_/]+/g, ' ');
  return [...findPrivateDetails(path, terms, isContent(path) ? CONTENT_RULES : CREDENTIALS), ...findPrivateDetails(spaced, terms, [])]
    .map(({ rule }) => `${rule} in the file name`);
}

export function checkAsset(bytes, terms) {
  const text = bytes.toString('latin1');
  const problems = findPrivateDetails(text.replace(/[^\x20-\x7e]+/g, '\n'), terms, CREDENTIALS).map(({ rule }) => `${rule} inside the asset`);
  if (/Exif\0\0|http:\/\/ns\.adobe\.com\/xap|eXIf|EXIF/.test(text)) problems.push('asset carries metadata, which can include a location; remove it');
  return [...new Set(problems)];
}

async function scanContent(root, terms) {
  const problems = [];
  let scanned = 0;
  for (const folder of ['src/content', 'src/data']) {
    for (const file of (await readdir(resolve(root, folder), { recursive: true })).sort()) {
      if (!/\.(?:md|mdx|json|ya?ml)$/i.test(file)) continue;
      scanned++;
      const path = `${folder}/${file.split(sep).join('/')}`;
      const name = safeName(path, scanned, terms);
      for (const problem of new Set(checkPath(path, terms))) problems.push(`${name}: ${problem}`);
      for (const { line, rule } of findPrivateDetails(await readFile(resolve(root, path), 'utf8'), terms)) problems.push(`${name}:${line}: ${rule}`);
    }
  }
  return { problems, scanned };
}

function scanOutgoing(root, base, prText, terms) {
  const git = (...args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  const problems = [];
  // Every commit is public, not only the final state, so check each one.
  const commits = git('rev-list', '--reverse', `${base}..HEAD`).toString().split('\n').filter(Boolean);
  const assets = new Set();
  commits.forEach((commit, index) => {
    const where = `commit ${index + 1} of ${commits.length}`;
    const [emails, ...message] = git('show', '-s', '--format=%ae %ce%n%an%n%cn%n%B', commit).toString().split('\n');
    if (emails.split(' ').some((email) => !COMMIT_EMAILS.test(email) && !PUBLIC_EMAILS.has(email))) problems.push(`${where}: author or committer email is not a public address`);
    const rules = CONTENT_RULES.filter(([rule]) => !/^internal/.test(rule) && rule !== 'email address');
    for (const { rule } of findPrivateDetails(message.join('\n'), terms, rules)) problems.push(`${where}: ${rule} in the commit message or author name`);
    const parent = git('rev-list', '--parents', '-n', '1', commit).toString().trim().split(' ')[1];
    const files = git('diff', '--name-only', '-z', '--no-renames', '--diff-filter=AM', parent, commit).toString().split('\0').filter(Boolean);
    files.forEach((path, position) => {
      const name = `${where}, ${safeName(path, position + 1, terms)}`;
      for (const problem of new Set(checkPath(path, terms))) problems.push(`${name}: ${problem}`);
      if (ASSET.test(path)) {
        assets.add(path);
        for (const problem of checkAsset(git('show', `${commit}:${path}`), terms)) problems.push(`${name}: ${problem}`);
      }
      const added = git('diff', '--unified=0', '--text', '--no-renames', parent, commit, '--', path).toString().split('\n')
        .filter((line) => line.startsWith('+') && !line.startsWith('+++ ')).map((line) => line.slice(1)).join('\n');
      for (const { rule } of findPrivateDetails(added, terms, isContent(path) ? CONTENT_RULES : CREDENTIALS)) problems.push(`${name}: ${rule} in an added line`);
    });
  });
  if (prText !== undefined) {
    const rules = CONTENT_RULES.filter(([rule]) => !/^internal/.test(rule));
    for (const { line, rule } of findPrivateDetails(prText, terms, rules)) problems.push(`pull request text, line ${line}: ${rule}`);
  }
  return { problems: [...new Set(problems)], commits: commits.length, assets: assets.size };
}

class Stop extends Error {}
async function readInput(path, what) {
  try { return await readFile(path, 'utf8'); } catch { throw new Stop(`${what} could not be read`); }
}

async function main(args) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const termsFile = process.env.PRIVATE_TERMS_FILE;
  const outgoing = args[0] === '--outgoing';
  if (args.length && !(outgoing && args[1] && args.length <= 3)) throw new Stop('use no arguments, or --outgoing <base> [pull request text file]');
  let terms = [];
  if (termsFile) {
    terms = parseTerms(await readInput(termsFile, 'the private terms file'));
    if ((await realpath(termsFile)).startsWith(await realpath(root))) throw new Stop('the private terms file must be kept outside this repository');
  }
  if (outgoing && !terms.length) throw new Stop('a push check needs PRIVATE_TERMS_FILE, with at least one term');
  const { problems, scanned } = await scanContent(root, terms);
  let summary = `${scanned} content files`;
  if (outgoing) {
    const result = scanOutgoing(root, args[1], args[2] && await readInput(args[2], 'the pull request text file'), terms);
    problems.push(...result.problems);
    summary += `, ${result.commits} commits, ${result.assets} assets to look at by eye`;
    if (!result.commits) throw new Stop('there are no outgoing commits to check');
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
