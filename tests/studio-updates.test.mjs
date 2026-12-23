import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { findPrivateDetails, parseTerms } from '../scripts/check-public-content.mjs';

// Run after npm run build, like the other public route tests.
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const entries = (await readdir(new URL('../src/content/updates/', import.meta.url))).filter((file) => file.endsWith('.md'));
const home = await read('dist/index.html');
const archive = await read('dist/updates/index.html');
const homeLinks = [...home.matchAll(/href="\/updates\/#([^"]+)"/g)].map(([, id]) => id);
const archiveIds = [...archive.matchAll(/<article id="([^"]+)"/g)].map(([, id]) => id);

test('the archive lists every update once, newest first', () => {
  assert.equal(archiveIds.length, entries.length);
  assert.equal(new Set(archiveIds).size, entries.length);
  const dates = [...archive.matchAll(/<time datetime="([^"]+)"/g)].map(([, date]) => date);
  assert.deepEqual(dates, [...dates].sort().reverse());
});

test("What's New shows the latest three, between the gateway cards and the newsletter", () => {
  assert.deepEqual(homeLinks, archiveIds.slice(0, 3));
  const order = ['gateway-grid', 'whats-new-title', 'newsletter-band'].map((name) => home.indexOf(name));
  assert.ok(order.every((position) => position > 0), 'all three sections exist');
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('related project links point at pages that were built', async () => {
  const links = [...archive.matchAll(/href="(\/projects\/[^/"]+\/)"/g)].map(([, href]) => href);
  assert.ok(links.length > 0);
  for (const href of links) await access(new URL(`../dist${href}index.html`, import.meta.url));
});

test('the content check reports each kind of private detail', () => {
  for (const [rule, text] of [
    ['IP address', 'Runs at 192.0.2.10'],
    ['private hostname', 'See box.example.ts.net'],
    ['private workspace or console link', 'https://app.notion.com/p/abc'],
    ['staging or preview host', 'https://members-staging.bigsoxstudios.com'],
    ['credential', 'api_key: abc123'],
    ['internal task, ticket or PR reference', 'Finished Task #28'],
    ['internal identifier', 'f'.repeat(40)],
    ['phone number', 'Call 512-555-0100'],
    ['email address', 'someone@example.com'],
  ]) assert.ok(findPrivateDetails(text).some((finding) => finding.rule === rule), rule);
});

test('the content check accepts ordinary copy and applies a private terms list', () => {
  const copy = 'On October 23, 2026 we finished version 2.1. Write to support@bigsoxstudios.com.';
  assert.deepEqual(findPrivateDetails(copy), []);
  const terms = parseTerms('Example Codename\n\n');
  assert.deepEqual(findPrivateDetails('First line\nThe example codename ships', terms), [{ line: 2, rule: 'private term' }]);
});
