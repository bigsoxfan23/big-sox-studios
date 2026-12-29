import { getCollection } from 'astro:content';
import quietNotes from '../data/newsletter-quiet.json';
import { canSend, emailDigest, issueEmail, quietEmail } from './newsletter-email.mjs';
import { pictureIsReady } from './newsletter-picture.mjs';

// Newest first. Any mistake stops the build. Messages never repeat what an issue says,
// because build logs for this repository are public.
export async function getIssues() {
  const issues = (await getCollection('newsletter')).map(({ id, data }) => ({ ...data, id })).sort((a, b) => b.sendOn.localeCompare(a.sendOn));
  const problems: string[] = [];
  for (const issue of issues) {
    const where = `issue ${issue.number}`;
    if (!/^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(issue.id) || !issue.id.startsWith(`${issue.sendOn}-`)) problems.push(`${where}: the filename must be its sending day and a short name`);
    if (new Date(issue.sendOn).getUTCDay() !== 4 || new Date(issue.sendOn).toISOString().slice(0, 10) !== issue.sendOn) problems.push(`${where}: the sending day is not a Thursday`);
    if (issue.picture && !pictureIsReady(issue.picture.src)) problems.push(`${where}: the picture is missing or over 300 KB`);
    if (!canSend(issueEmail(issue))) problems.push(`${where}: the finished email would not be sent`);
  }
  if (new Set(issues.map(({ sendOn }) => sendOn)).size < issues.length) problems.push('two issues share a sending day');
  if (issues.some(({ number }, index) => index > 0 && number >= issues[index - 1].number)) problems.push('issue numbers must go up with the dates');
  if (problems.length) throw new Error(`Newsletter:\n- ${problems.join('\n- ')}`);
  return issues;
}

// Fingerprints of the emails this build would send. No content, so it cannot become a source for one.
export async function getSeal() {
  const quiet = quietNotes.notes.map(quietEmail);
  if (!quiet.every(canSend) || new Set(quiet.map(({ id }) => id)).size < quiet.length) throw new Error('Newsletter: a quiet-week note would not be sent');
  const emails = [...(await getIssues()).slice(0, 8).map(issueEmail), ...quiet];
  return { version: 1, emails: Object.fromEntries(await Promise.all(emails.map(async (email) => [email.id, await emailDigest(email)]))) };
}
export const longDate = (day: string) => new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(day));
