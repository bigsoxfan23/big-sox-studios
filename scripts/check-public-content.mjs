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

const PUBLIC_EMAILS = new Set(['support@bigsoxstudios.com', 'newsletter@news.bigsoxstudios.com']);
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
const STREET = new RegExp(`(?<![\\w.#/-])(\\d{1,6})[a-z]?(?:-\\d+)?\\s+((?:[\\p{L}\\d'’.-]+\\s+){1,5}?)(${CLEAR_STREET}|${VAGUE_STREET})(?!['’]?[\\p{L}\\d-])`, 'giu');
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
const findTerms = (text, terms) => {
  if (!terms.length) return [];
  const views = text.split('\n').map(reveal);
  // The first view keeps the text inside tags; the last one joins text split by tags.
  return ordered(new Map([0, -1].flatMap((view) => termsIn(views.map((line) => line.at(view)), terms)).map((finding) => [finding.line, finding])).values());
};
function termsIn(lines, terms) {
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

const ordered = (findings) => [...findings].sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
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
  findTerms(text, terms).forEach(add);
  return ordered(findings.values());
}

// Source code needs things that content never does, so some files get exceptions. They
// depend on the format, not only the folder, and a private term is never excepted.
//   source  program files in the code folders: reserved examples, hexadecimal IDs, task
//           and PR numbers, and (except in page templates) text like a street address
//   config  the named build files that must hold IDs: the same, but data credential rules
//   sample  other files in the code folders (CSV, YAML, JSON, email): reserved examples only
//   content everything else: no exceptions
const CODE_FOLDER = /^(?:tests|scripts|acceptance|mail-desk|members-portal-(?:staging|production)|membership|membership-notify|newsletter|owner-canary|owner-launchpad|portal)\/|^src\/(?:components|layouts|lib|pages|styles)\/|^public\/admin\//;
const CONFIG = /^(?:.*\/)?wrangler[\w.-]*\.toml$|^(?:.*\/)?(?:package|package-lock|tsconfig)\.json$|^\.github\/workflows\/[^/]+\.yml$|^owner-canary\/tests\/baseline(?:-approved)?\.json$/;
const SOURCE = /\.(?:mjs|js|ts|astro|css|sql|html)$/i;
const DATA = /\.(?:csv|tsv|ya?ml|json|toml|ini|conf|cfg|properties|xml|sh)$|(?:^|\/)\.(?:env|dev\.vars)[^/]*$/i;
export function kindOf(path) {
  if (CONFIG.test(path)) return 'config';
  if (SOURCE.test(path) && (CODE_FOLDER.test(path) || /^(?:src\/)?[^/]+$/.test(path))) return 'source';
  return CODE_FOLDER.test(path) && !/\.(?:md|mdx|txt|svg)$/i.test(path) ? 'sample' : 'content';
}

// Names and addresses reserved for documentation, this machine's own address
// (127.0.0.x), 555-01xx phone numbers and no-reply addresses.
export const withoutReservedExamples = (text) => text
  .replace(/\bnoreply@(?:github|anthropic)\.com\b(?!\.[a-z])/gi, 'EXAMPLE')
  .replace(/[\w.%+-]+@(?:[\w-]+\.)*(?:example(?:\.(?:com|net|org|test|invalid))?|test|invalid)\b(?!\.[a-z])/gi, 'EXAMPLE')
  .replace(/\b(?:127\.0\.0|192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}\b/g, 'EXAMPLE')
  .replace(/\b2001:db8:[0-9a-f:]*/gi, 'EXAMPLE')
  .replace(/(?:\+?1[ .-]?)?\(?\b[2-9]\d{2}\)?[ .-]?555[ .-]?01\d{2}\b/g, 'EXAMPLE');

const KEY = '(?:password|passcode|passwd|passphrase|pwd|secret|(?:api|access|private)[_-]?key|token)';
// "typeof token === 'string'" names a type, "password: 'password'" names a field, and
// "${...}" refers to a value kept elsewhere.
const isLiteral = (value) => !new RegExp(`^(?:string|number|boolean|object|undefined|function|required|optional|${KEY})$`, 'i').test(value) && !/^\$|\$\{/.test(value);
// A test may hold a stand-in only if a separate word in it says so ("synthetic-token").
const STAND_IN = /(?:^|[-_.])(?:synthetic|placeholder|fixture|fake|forged|invented|example|dummy|offline|invalid|test)(?=$|[-_.\d])/i;
// Exact stand-ins that existing code compares with or tests with. Only these whole values.
const KNOWN_SOURCE = new Set(['offline-placeholder']);
const KNOWN_TEST = new Set(['another-password', 'different', 'fresh-token', 'ignored', 'must-not-escape', 'PRIVATE_TOKEN', 'real-looking-key', 'service']);
const isTest = (path) => /(?:^|\/)tests?\/|\.test\.mjs$/.test(path);

// In data files every assigned value is literal, with or without quotes.
const DATA_CREDENTIALS = [
  ['credential', new RegExp(`${KEY}["']?\\s*[:=>]\\s*(?:"([^"]{6,})"|'([^']{6,})'|([^\\s"',;#<]{6,}))`, 'gi'), ([, a, b, c]) => isLiteral(a ?? b ?? c)],
  ['credential', new RegExp(`${KEY}["']?\\s*[,;|\\t]\\s*["']?([^\\s"',;|]+)`, 'gi'), ([, value]) => looksSecret(value)],
];
// In a table, the name is in the header row and the values are in the rows below it.
function parseTable(text, separator) {
  const rows = [];
  let cells = [], cell = '', quoted = false, line = 1, start = 1;
  const endCell = () => { cells.push({ text: cell.trim(), line: start }); cell = ''; start = line; };
  for (let at = 0; at < text.length; at++) {
    const next = text[at];
    if (quoted) {
      if (next === '\n') line++;
      if (next !== '"') cell += next;
      else if (text[at + 1] === '"') { cell += '"'; at++; } else quoted = false;
    } else if (next === '"' && !cell.trim()) { quoted = true; cell = ''; start = line; } else if (next === separator) endCell();
    else if (next === '\n') { line++; endCell(); rows.push(cells); cells = []; } else cell += next;
  }
  endCell();
  rows.push(cells);
  return quoted ? null : rows;
}
const CREDENTIAL_COLUMN = new RegExp(`(?:${KEY}|passwords|credentials?)(?:_(?:value|text|hash|plain))?_?\\d*$`, 'i');
// Ordinary entries in such a column: a state, a date or a masked value.
const NOT_A_VALUE = /^(?:EXAMPLE|(?:un|not[ _-])?(?:changed|set|used|stored|known)|enabled|disabled|active|inactive|expired|missing|pending|revoked|rotated|hidden|redacted|removed|\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?|[*•xX.-]+)$/i;
function tableCredentials(text) {
  const found = [];
  for (const separator of [',', ';', '\t', '|']) {
    // An unclosed quote would hide the rest of the file, so then read quotes as text.
    const rows = (parseTable(text, separator) ?? parseTable(text.replaceAll('"', ' '), separator))
      .filter((row) => row.some((cell) => cell.text) && !row[0].text.startsWith('#'));
    // A title may come before the header, which is the first row with several cells.
    const top = Math.max(0, rows.findIndex((row) => row.length > 1));
    // A name that still holds a separator was split by the wrong one.
    const columns = (rows[top] ?? []).map((cell) => !/[,;\t|]/.test(cell.text) && CREDENTIAL_COLUMN.test(decode(cell.text).replace(/\([^)]*\)/g, '').trim().replace(/\s+/g, '_')));
    for (const row of rows.slice(top + 1)) {
      for (const [index, cell] of row.entries()) {
        if (columns[index] && cell.text.length >= 6 && isLiteral(cell.text) && !NOT_A_VALUE.test(cell.text)) found.push({ line: cell.line, rule: 'credential' });
      }
    }
  }
  return found;
}
// In source, an unquoted value is a variable, so only quoted ones count, plus comments.
const sourceCredentials = (counts) => [
  ...CREDENTIAL_FORMATS,
  ['credential', new RegExp(`${KEY}["']?\\]?\\s*(?::\\s*string\\s*)?(?:[!=]==?|\\?\\?=?|\\|\\|=?|[:=])\\s*(["'\`])((?:(?!\\1)[^\\s]){6,})\\1`, 'gi'), ([, , value]) => counts(value)],
  ['credential', /(["'`])bearer\s+([\w.~+/=-]{6,})\1/gi, ([, , value]) => counts(value)],
  ['credential', /authorization["']?\]?\s*[:=,]\s*["'`]?(?:bearer|basic)\s+([\w.~+/=-]{6,})/gi, ([, value]) => counts(value)],
  ['credential', /\b(?:bearer|basic)\s+([\w.~+/=-]{16,})/gi, ([, value]) => counts(value)],
  ['credential', /^\s*(?:\/\/|\/?\*|<!--|--|#).*\b(?:password|passcode|passwd|passphrase|secret|api[ _-]?key|token)\b["']?\s*(?:[:=]|\bis\b)\s*["']?([^\s"',;]+)/gi, ([, value]) => looksSecret(value) && counts(value)],
];
const CODE_ONLY = new Set(['internal identifier', 'internal task, ticket or PR reference', 'street address']);
const forCode = RULES.filter(([rule]) => !CODE_ONLY.has(rule));
const forSource = forCode.filter(([rule]) => rule !== 'credential');
export function checkText(path, text, terms = []) {
  const kind = kindOf(path);
  let rules = RULES;
  if (kind === 'config') rules = forCode;
  if (kind === 'source') rules = [...forSource, ...sourceCredentials((value) => isLiteral(value) && !KNOWN_SOURCE.has(value) && !(isTest(path) && (KNOWN_TEST.has(value) || STAND_IN.test(value))))];
  else if (kind === 'sample' || DATA.test(path)) rules = [...rules, ...DATA_CREDENTIALS];
  // Page templates hold visible copy, so street addresses count there.
  if (kind === 'source' && /\.(?:astro|html)$/i.test(path)) rules = [...rules, ...RULES.filter(([rule]) => rule === 'street address')];
  let readable = kind === 'content' ? text : withoutReservedExamples(text);
  if (/\.svg$/i.test(path)) readable = withoutCoordinates(readable);
  const table = /\.(?:csv|tsv)$/i.test(path) ? tableCredentials(readable) : [];
  const found = [...findPrivateDetails(readable, [], rules), ...table, ...findTerms(text, terms)];
  return ordered(new Map(found.map((finding) => [`${finding.line} ${finding.rule}`, finding])).values());
}

// Drawing coordinates look like phone numbers. Leave an attribute out only if all of it
// is valid drawing data; anything else in it is read like other text.
// Each number becomes "#", then the order and count must fit the attribute.
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d{1,2}(?!\d))?/gi;
const LIST = /^\s*#(?:[\s,;]+#)*;?\s*$/;
const DRAWING = {
  d: /^m(?:##)+(?:[mlt](?:##)+|[hv]#+|c(?:#{6})+|[sq](?:#{4})+|a#+|z)*$/i,
  points: /^(?:##)+$/,
  viewBox: /^#{4}$/,
  transform: /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\(#{1,6}\))+$/i,
  values: LIST, keyTimes: LIST, keySplines: LIST,
};
const isDrawing = (name, value) => !value.includes('#')
  && DRAWING[name].test(value.replace(NUMBER, (number) => (/\d{7}/.test(number.split('.')[0]) ? '!' : '#')).replace(DRAWING[name] === LIST ? '' : /[\s,]+/g, ''));
const withoutCoordinates = (text) => text.replace(/(\s)(d|points|transform|viewBox|values|keyTimes|keySplines)=("[^"]*"|'[^']*')/g,
  (all, space, name, quoted) => (isDrawing(name, quoted.slice(1, -1)) ? space + quoted.replace(/[^\n]+/g, ' ') : all));

// Separators in a path can split a term, so check it as written and as words.
export const checkPath = (path, terms = []) =>
  [...new Set([path, path.replace(/[-_/]+/g, ' ')].flatMap((view) => findPrivateDetails(view, terms)).map(({ rule }) => `${rule} in the file name`))];

const isBinary = (bytes) => bytes.includes(0) || !Buffer.from(bytes.toString('utf8')).equals(bytes);
// Readable text inside an image: descriptions, captions and other notes. Compressed
// picture data also contains stray short runs, so patterns and terms of one or two
// letters need eight characters in a row. Longer terms need only three.
const PRIVATE_IP = ['private IP address', /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.]*\d)/g, ([ip]) => isIP(ip) === 4 && isPrivateIPv4(ip)];
const ASSET_RULES = [...RULES.filter(([rule]) => ['credential', 'email address', 'phone number', 'street address', 'private hostname', 'private workspace or console link'].includes(rule)), PRIVATE_IP];
const runsOf = (text, length) => (text.match(new RegExp(`[^\\p{C}\\ufffd]{${length},}`, 'gu')) ?? []).join('\n');
// A PNG keeps notes in text chunks. The checksum after a note can look like more of the
// note, so read each chunk by its stated length. Compressed notes are not read.
function pngNotes(bytes) {
  const notes = [];
  if (bytes.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n') return notes;
  for (let at = 8; at + 8 <= bytes.length;) {
    const end = at + 8 + bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (type === 'tEXt') notes.push(bytes.toString('latin1', at + 8, end));
    if (type === 'iTXt') notes.push(bytes.toString('utf8', at + 8, end));
    at = end + 4;
  }
  return notes;
}
export function checkBinary(bytes, terms = []) {
  const latin = bytes.toString('latin1');
  // Some tools store notes with a zero byte beside every letter.
  const wide = (latin.match(/(?:[\x20-\x7e]\0){3,}[\x20-\x7e]?/g) ?? []).map((text) => text.replaceAll('\0', '')).join('\0');
  const short = terms.filter(({ compact }) => compact.length < 3);
  const long = terms.filter(({ compact }) => compact.length >= 3);
  const found = [bytes.toString('utf8'), wide, ...pngNotes(bytes)].flatMap((text) => [
    ...findPrivateDetails(runsOf(text, 8), short, ASSET_RULES),
    ...findTerms(runsOf(text, 3), long),
  ]);
  const problems = found.map(({ rule }) => `${rule} inside the asset`);
  if (/Exif\0\0|http:\/\/ns\.adobe\.com\/xap|eXIf|EXIF/.test(latin)) problems.push('asset carries metadata, which can include a location; remove it');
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
    const [author, committer, ...message] = git('show', '-s', '--format=%ae%n%ce%n%an%n%cn%n%B', commit).toString().split('\n');
    const emails = [author, committer];
    if (emails.some((email) => !COMMIT_EMAILS.test(email) && !PUBLIC_EMAILS.has(email))) problems.push(`${where}: author or committer email is not a public address`);
    const credited = message.map((line) => line.replace(/^(Co-authored-by: .*)<([^<>\s]+)>\s*$/i, (all, name, email) => (COMMIT_EMAILS.test(email) ? name : all)));
    // An allowed address can still contain a private term, so terms are looked for in
    // the complete text, before any address is left out.
    const found = [...findPrivateDetails(credited.join('\n')), ...findTerms(message.join('\n'), terms), ...emails.flatMap((email) => findTerms(email, terms))];
    for (const rule of new Set(found.map((finding) => finding.rule))) problems.push(`${where}: ${rule} in the commit message, author or co-author`);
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
