// Stops private details reaching the public site. Scans the content that the CMS
// and the weekly editorial review can change.
//
//   node scripts/check-public-content.mjs
//   PRIVATE_TERMS_FILE=/path/outside/repo node scripts/check-public-content.mjs
//
// This repository and its CI logs are public. Findings therefore name the rule and
// the line, never the matched text, and names that are private in themselves belong
// in the optional PRIVATE_TERMS_FILE (one term per line), never in this file.
// Passing is not proof that content is safe to publish: a person still reads it.
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_EMAILS = new Set(['support@bigsoxstudios.com']);
const RULES = [
  ['IP address', /\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
  ['private hostname', /\b[a-z0-9-]+\.(?:ts\.net|local|lan|internal|home\.arpa)\b/gi],
  ['private network tool', /\btailscale\b/gi],
  ['private workspace or console link', /\b(?:notion\.(?:so|com|site)|dash\.cloudflare\.com|claude\.ai|chatgpt\.com)\b/gi],
  ['staging or preview host', /\b[a-z0-9.-]*(?:staging|canary)[a-z0-9-]*\.bigsoxstudios\.com\b|\bworkers\.dev\b/gi],
  ['credential', /-----BEGIN|\b(?:gh[pousr]_|github_pat_|sk-|re_|xox[abprs]-|AKIA)[A-Za-z0-9_-]{8,}|\b(?:password|secret|api[ _-]?key|token)\s*[:=]\s*\S+/gi],
  ['internal task, ticket or PR reference', /\b(?:task|ticket|PR|pull request|case)\s*#\s*\d+/gi],
  ['internal identifier', /\b[0-9a-f]{40}\b|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi],
  ['phone number', /(?:\+?1[ .-]?)?\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/g],
  ['email address', /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, (match) => !PUBLIC_EMAILS.has(match.toLowerCase())],
];

export function findPrivateDetails(text, privateTerms = []) {
  const findings = [];
  text.split('\n').forEach((line, index) => {
    for (const [rule, pattern, isPrivate = () => true] of RULES) {
      if ([...line.matchAll(pattern)].some(([match]) => isPrivate(match))) findings.push({ line: index + 1, rule });
    }
    const lower = line.toLowerCase();
    if (privateTerms.some((term) => lower.includes(term))) findings.push({ line: index + 1, rule: 'private term' });
  });
  return findings;
}

export const parseTerms = (text) => text.split('\n').map((line) => line.trim().toLowerCase()).filter(Boolean);

async function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const termsFile = process.env.PRIVATE_TERMS_FILE;
  const terms = termsFile ? parseTerms(await readFile(termsFile, 'utf8')) : [];
  let scanned = 0;
  let failed = 0;
  for (const folder of ['src/content', 'src/data']) {
    for (const file of await readdir(resolve(root, folder), { recursive: true })) {
      if (!/\.(?:md|mdx|json|ya?ml)$/.test(file)) continue;
      scanned++;
      for (const { line, rule } of findPrivateDetails(await readFile(resolve(root, folder, file), 'utf8'), terms)) {
        failed++;
        console.error(`${folder}/${file}:${line}: ${rule}`);
      }
    }
  }
  console.log(`Public content check: ${scanned} files, ${failed} findings${termsFile ? '' : ' (no private terms list supplied)'}`);
  if (failed || scanned === 0) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
