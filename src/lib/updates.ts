import { getCollection } from 'astro:content';

// Titles that differ only by case, punctuation or spacing count as duplicates.
const normalize = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Studio Updates, newest first. Every page that shows updates loads them here, so
// a bad entry stops the build (and the deployment) instead of reaching visitors.
export async function getUpdates(now = new Date()) {
  const projects = new Map((await getCollection('projects')).map(({ data }) => [data.slug, data.title]));
  const seen = new Map<string, string>();
  const updates = (await getCollection('updates')).map((entry) => {
    const { title, date, projects: slugs } = entry.data;
    const duplicate = seen.get(normalize(title));
    if (duplicate) throw new Error(`Studio Updates: "${entry.id}" repeats the title of "${duplicate}"`);
    seen.set(normalize(title), entry.id);
    if (date > now) throw new Error(`Studio Updates: "${entry.id}" is dated in the future`);
    const related = slugs.map((slug) => {
      const name = projects.get(slug);
      if (!name) throw new Error(`Studio Updates: "${entry.id}" links to unknown project "${slug}"`);
      return { name, href: `/projects/${slug}/` };
    });
    return { id: entry.id, entry, related, ...entry.data };
  });
  return updates.sort((a, b) => b.date.getTime() - a.date.getTime() || a.title.localeCompare(b.title));
}

// Dates are stored as calendar days, so format them in UTC or they shift a day.
export const formatDate = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const formatMonth = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const isoDate = (date: Date) => date.toISOString().slice(0, 10);
