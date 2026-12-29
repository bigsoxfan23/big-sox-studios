// Loads Markdown entries like Astro's glob(), but reports mistakes by position and
// field name only. Astro's own messages repeat filenames, values and unknown field
// names, and the build logs for this repository are public.
import { readdir, readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { glob } from 'astro/loaders';

const HARMLESS = /^(?:No files found matching|The base directory)/;

/**
 * @param {any} options Options for glob(), plus label, schema and an optional folder check.
 * @returns {import('astro/loaders').Loader}
 */
export function quietGlob({ label, schema, check, ...options }) {
  const source = glob(options);
  return {
    name: `quiet-${label}`,
    load: async (/** @type {any} */ context) => {
      const folder = fileURLToPath(new URL(`${options.base}/`, context.config.root));
      await check?.(folder);
      const files = (await readdir(folder, { recursive: true, withFileTypes: true }))
        .filter((item) => !item.isDirectory() && /\.(?:mdx?|json)$/.test(item.name))
        .map((item) => `${item.parentPath}/${item.name}`)
        .sort((a, b) => (relative(folder, a) < relative(folder, b) ? -1 : 1));
      const problems = [];
      for (const [index, file] of files.entries()) {
        const where = `file ${index + 1} of ${files.length}, in name order`;
        const type = context.entryTypes.get(file.slice(file.lastIndexOf('.')));
        if (!type) continue;
        let data;
        try {
          ({ data } = await type.getEntryInfo({ contents: await readFile(file, 'utf8'), fileUrl: pathToFileURL(file) }));
        } catch {
          problems.push(`${where}: the file is not valid YAML or JSON`);
          continue;
        }
        const fields = (schema.safeParse(data).error?.issues ?? [])
          .map(({ path }) => (Object.hasOwn(schema.shape, path[0] ?? '') ? `${path[0]} is missing or not allowed` : 'it has a field that is not allowed'));
        for (const problem of new Set(fields)) problems.push(`${where}: ${problem}`);
      }
      if (problems.length) throw new Error(`${label}:\n- ${problems.join('\n- ')}`);
      // A watcher means the local development server, where full messages are useful.
      if (context.watcher) return source.load(context);
      const { logger } = context;
      const quiet = (level) => (message) => logger[level](HARMLESS.test(message) ? message : `${label}: an entry has a problem; run the site locally for details`);
      try {
        await source.load({ ...context, logger: { info: (message) => logger.info(message), debug() {}, warn: quiet('warn'), error: quiet('error') } });
      } catch {
        throw new Error(`${label}: an entry could not be loaded; run the site locally for details`);
      }
    },
  };
}
