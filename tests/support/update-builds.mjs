// Builds a throwaway copy of the site with its own set of content files.
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const root = fileURLToPath(new URL('../../', import.meta.url));
const copies = [];
after(() => Promise.all(copies.map((folder) => rm(folder, { recursive: true, force: true }))));

// Each copy keeps its own Astro cache, because node_modules is shared.
export async function build(updates, otherFiles = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'studio-updates-'));
  copies.push(folder);
  for (const item of ['src', 'public', 'membership', 'package.json', 'tsconfig.json']) await cp(join(root, item), join(folder, item), { recursive: true });
  await symlink(join(root, 'node_modules'), join(folder, 'node_modules'), 'dir');
  await writeFile(join(folder, 'astro.config.mjs'), `import membershipHeaders from './membership/build-headers.mjs';
export default { integrations: [membershipHeaders()], output: 'static', site: 'https://bigsoxstudios.com', cacheDir: './.cache', vite: { cacheDir: './.vite' } };
`);
  const target = join(folder, 'src/content/updates');
  await rm(target, { recursive: true });
  await mkdir(target);
  const files = [...Object.entries(updates).map(([name, text]) => [join(target, name), text]), ...Object.entries(otherFiles).map(([name, text]) => [join(folder, name), text])];
  for (const [path, text] of files) {
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, text);
  }
  const result = await promisify(execFile)(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: folder, env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }, maxBuffer: 1 << 26,
  }).then(({ stdout, stderr }) => ({ ok: true, log: stdout + stderr }), ({ stdout, stderr }) => ({ ok: false, log: stdout + stderr }));
  return { folder, ...result };
}

export const update = ({ title = 'An update', date = '2026-01-31', status = 'Completed', summary = 'Synthetic.', extra = '' } = {}) =>
  `---\ntitle: ${JSON.stringify(title)}\ndate: ${date}\nstatus: ${status}\nsummary: ${JSON.stringify(summary)}\n${extra}---\n`;
