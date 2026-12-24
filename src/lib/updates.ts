import { getCollection } from 'astro:content';
import { foldArchive } from './update-files.mjs';

// Titles that differ only by case, punctuation or spacing count as duplicates.
const normalize = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Studio Updates, newest first. Every page that shows updates loads them here, so
// a bad entry stops the build (and the deployment) instead of reaching visitors.
// Filenames and dates are checked earlier, in update-files.mjs.
export async function getUpdates() {
  const projects = new Map((await getCollection('projects')).map(({ data }) => [data.slug, data.title]));
  const titles = new Set<string>();
  const updates = (await getCollection('updates')).map(({ id, data }) => {
    const { projects: slugs, detail, ...rest } = data;
    const day = isoDate(data.date);
    const title = normalize(data.title);
    if (titles.has(title)) throw new Error(`Studio Updates: an entry dated ${day} repeats another entry's title`);
    titles.add(title);
    const related = slugs.map((slug) => {
      const name = projects.get(slug);
      if (!name) throw new Error(`Studio Updates: an entry dated ${day} links to an unknown project`);
      return { name, href: `/projects/${slug}/` };
    });
    // Plain text: a blank line starts a new paragraph. Astro escapes any markup.
    const paragraphs = detail.split(/\n\s*\n/).map((text) => text.trim()).filter(Boolean);
    return { id, related, paragraphs, ...rest };
  });
  return updates.sort((a, b) => b.date.getTime() - a.date.getTime() || a.title.localeCompare(b.title));
}

// Dates are stored as calendar days, so format them in UTC or they shift a day.
export const formatDate = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const formatMonth = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const isoDate = (date: Date) => date.toISOString().slice(0, 10);

// The archive page's layout: open entries, then one folded group per year.
export const archiveGroups = (updates: Awaited<ReturnType<typeof getUpdates>>) =>
  foldArchive(updates).map(({ year, items }) => ({
    year,
    count: items.length,
    months: [...new Set(items.map(({ date }) => formatMonth(date)))]
      .map((month) => ({ month, items: items.filter(({ date }) => formatMonth(date) === month) })),
  }));
