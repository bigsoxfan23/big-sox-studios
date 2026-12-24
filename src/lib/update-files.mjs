// Rules for the raw files in src/content/updates. They run before Astro parses
// anything, because parsing hides mistakes: YAML turns "2026-02-30" into March 2,
// and two similar filenames can become one entry. Errors never repeat file text
// or unexpected filenames, since build logs for this repository are public.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const FILENAME = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const DATE_LINE = /^date:[ \t]*(["']?)(\d{4}-\d{2}-\d{2})\1[ \t]*$/;

export function isCalendarDate(text) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!parts || text < '2000') return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

// Today in the studio's own time zone, as YYYY-MM-DD.
export const studioToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export const isUpdateFilename = (name) => FILENAME.test(name) && isCalendarDate(name.slice(0, 10));

// Returns the problems in one file. An empty list means it is acceptable.
export function checkUpdateText(text, today = studioToday()) {
  const parts = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(text);
  if (!parts) return ['it needs frontmatter between two --- lines'];
  const problems = [];
  const dates = parts[1].split(/\r?\n/).filter((line) => /^\s*["']?date["']?\s*:/i.test(line));
  const date = dates.length === 1 ? DATE_LINE.exec(dates[0])?.[2] : undefined;
  if (!date || !isCalendarDate(date)) problems.push('date must be one real calendar day written as YYYY-MM-DD');
  else if (date > today) problems.push('date is in the future');
  if (parts[2]?.trim()) problems.push('text below the frontmatter is not allowed; use the detail field');
  return problems;
}

export async function checkUpdateFiles(folder, today = studioToday()) {
  const problems = [];
  const names = (await readdir(folder, { withFileTypes: true }))
    .filter(({ name }) => name !== '.gitkeep')
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const [index, item] of names.entries()) {
    const where = `file ${index + 1} of ${names.length}, in name order`;
    if (!item.isFile() || !isUpdateFilename(item.name)) {
      problems.push(`${where}: names must look like 2026-01-31-short-title.md, with no subfolders`);
      continue;
    }
    for (const problem of checkUpdateText(await readFile(join(folder, item.name), 'utf8'), today)) {
      problems.push(`${where}: ${problem}`);
    }
  }
  if (problems.length) throw new Error(`Studio Updates:\n- ${problems.join('\n- ')}`);
}

// Keeps /updates/ short: the newest entries stay open and the rest fold away by
// year. Expects newest first.
/**
 * @template {{ date: Date }} T
 * @param {T[]} updates
 * @param {number} [keep]
 * @returns {{ year?: number, items: T[] }[]}
 */
export function foldArchive(updates, keep = 10) {
  const byYear = new Map();
  for (const update of updates.slice(keep)) {
    const year = update.date.getUTCFullYear();
    byYear.set(year, [...(byYear.get(year) ?? []), update]);
  }
  return [{ items: updates.slice(0, keep) }, ...[...byYear].map(([year, items]) => ({ year, items }))];
}
