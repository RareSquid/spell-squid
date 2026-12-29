/**
 * Build the loadable extension into dist/.
 *
 *   node scripts/build.mjs           one-shot build
 *   node scripts/build.mjs --watch   rebuild content.js on change
 *
 * dist/ is what you point Firefox at (about:debugging → Load Temporary
 * Add-on → dist/manifest.json). It is the ONLY loadable folder in the repo:
 * the manifest template is src/manifest.base.json precisely so that pointing
 * Firefox at src/ fails loudly ("manifest.json not found") instead of loading
 * an extension whose content script does not exist.
 *
 * The manifest version is taken from package.json, so the version string has
 * exactly one place to be edited.
 */
import { build, context } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const watch = process.argv.includes('--watch');

const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

/** @type {import('esbuild').BuildOptions} */
const common = {
  bundle: true,
  format: 'iife',
  target: ['firefox140'], // strict_min_version in the manifest,
  platform: 'browser',
  charset: 'utf8',
  legalComments: 'none',
  logLevel: 'info',
  sourcemap: watch ? 'inline' : false,
  // The dictionary travels inside the bundle: no runtime fetch, so no page CSP
  // can stop the checker from loading and nothing has to be web-accessible.
  loader: { '.aff': 'text', '.dic': 'text', '.txt': 'text' },
};

const entries = [
  { in: join(root, 'src/content/index.js'), out: join(dist, 'content.js') },
  { in: join(root, 'src/popup/popup.js'), out: join(dist, 'popup/popup.js') },
];

async function copyStatic() {
  const manifest = JSON.parse(await readFile(join(root, 'src/manifest.base.json'), 'utf8'));
  manifest.version = pkg.version;
  await writeFile(join(dist, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await cp(join(root, 'src/popup/popup.html'), join(dist, 'popup/popup.html'));
  await cp(join(root, 'src/popup/popup.css'), join(dist, 'popup/popup.css'));
  // The dictionary itself is compiled into content.js; only its licence notice
  // ships as a separate file, because the BSD-style notice must travel with it.
  await mkdir(join(dist, 'dict'), { recursive: true });
  await cp(join(root, 'dict/README_en_AU.txt'), join(dist, 'dict/README_en_AU.txt'));
  // nspell and is-buffer are MIT: their notices ship with the bundled code.
  await mkdir(join(dist, 'licenses'), { recursive: true });
  await cp(join(root, 'node_modules/nspell/license'), join(dist, 'licenses/nspell.txt'));
  await cp(join(root, 'node_modules/is-buffer/LICENSE'), join(dist, 'licenses/is-buffer.txt'));
  await cp(join(root, 'assets'), join(dist, 'assets'), { recursive: true });
  await cp(join(root, 'icons'), join(dist, 'icons'), { recursive: true });
}

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, 'popup'), { recursive: true });
await copyStatic();

if (watch) {
  for (const entry of entries) {
    const ctx = await context({ ...common, entryPoints: [entry.in], outfile: entry.out });
    await ctx.watch();
  }
  console.log(`watching → ${dist}`);
} else {
  await Promise.all(entries.map((entry) => build({ ...common, entryPoints: [entry.in], outfile: entry.out })));
  console.log(`built ${pkg.name} ${pkg.version} → dist/`);
}