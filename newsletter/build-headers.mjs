import { createHash } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
// Adds a content security policy for the two newsletter pages to the built _headers
// file, using the final script bytes. The membership page's own policy is not changed.
export default function newsletterHeaders() {
  return { name: 'newsletter-csp', hooks: { 'astro:build:done': async ({ dir }) => {
    let rules = '';
    for (const page of ['newsletter/', 'newsletter/confirm/']) {
      const html = await readFile(new URL(`${page}index.html`, dir), 'utf8');
      const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(([, script]) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`);
      const check = 'https://challenges.cloudflare.com';
      rules += `\n/${page}\n  Content-Security-Policy: default-src 'self'; script-src 'self' ${check} ${[...new Set(hashes)].join(' ')}; frame-src ${check}; connect-src 'self' ${check}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n`;
    }
    await appendFile(new URL('_headers', dir), rules);
  } } };
}
