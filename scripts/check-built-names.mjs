// Fails the build if a name that must stay off the public site appears in dist/.
//
//   node scripts/check-built-names.mjs [folder]
//
// The name is kept only as a SHA-256 fingerprint, so this public file does not spell
// it out. A fingerprint is not encryption: someone who guesses the name can confirm it.
// Every file is read, including hidden descriptions, scripts, file names and readable
// notes inside images. Words drawn as pixels in an image cannot be detected.
import { hash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const fingerprint = (name) => ({ length: name.length, sha256: hash('sha256', name.toLowerCase()) });
const BLOCKED = [{ length: 7, sha256: '98f16d8e547705e425b5a90162a5e78f1f2e16e3a471d5b7622d05daea5bbd19' }];

const decode = (text) => text
  .replace(/&#x([0-9a-f]{1,5});?/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
  .replace(/&#(\d{1,6});?/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/%([2-7][0-9a-f])/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
const letters = (text) => text.normalize('NFKD').toLowerCase().replace(/[^a-z]+/g, '');

// Compare every run of letters, so spaces, punctuation and tags cannot split the name.
export function hasBlockedName(text, blocked = BLOCKED) {
  const plain = decode(text);
  const views = new Set([letters(plain), letters(plain.replace(/<[^>]*>/g, ''))]);
  return blocked.some(({ length, sha256 }) => {
    const seen = new Set();
    for (const view of views) {
      for (let at = 0; at + length <= view.length; at++) {
        const part = view.slice(at, at + length);
        if (seen.has(part)) continue;
        seen.add(part);
        if (hash('sha256', part) === sha256) return true;
      }
    }
    return false;
  });
}

export async function findBlockedFiles(folder, blocked = BLOCKED) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  if (!files.length) throw new Error('The built site is empty. Run the build first.');
  const found = [];
  for (const file of files) {
    const bytes = await readFile(file);
    const text = bytes.includes(0) ? (bytes.toString('latin1').match(/[\x20-\x7e]{4,}/g) ?? []).join('\n') : bytes.toString('utf8');
    const path = relative(folder, file);
    if (hasBlockedName(path, blocked) || hasBlockedName(text, blocked)) found.push(path);
  }
  return { files: files.length, found };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { files, found } = await findBlockedFiles(process.argv[2] ?? 'dist');
  if (found.length) {
    console.error(`A name that must stay private appears in ${found.length} of ${files} built files.`);
    for (const path of found) console.error(`  ${hasBlockedName(path) ? '(file name withheld)' : path}`);
    process.exit(1);
  }
  console.log(`Name check passed: ${files} built files.`);
}
