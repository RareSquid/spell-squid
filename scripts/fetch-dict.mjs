/**
 * Refresh the bundled Australian English dictionary from LibreOffice's
 * mirrors of the SCOWL word lists.
 *
 *   npm run dict
 *
 * Writes dict/en_AU.aff, dict/en_AU.dic and dict/README_en_AU.txt (the
 * copyright/permission notice that must ship with them). The files are
 * committed: nothing at build or run time reaches the network.
 */
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = 'https://raw.githubusercontent.com/LibreOffice/dictionaries/master/en';

const FILES = [
  ['en_AU.aff', 'en_AU.aff'],
  ['en_AU.dic', 'en_AU.dic'],
  ['README_en_AU.txt', 'README_en_AU.txt'],
];

for (const [remote, local] of FILES) {
  const url = `${base}/${remote}`;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  const body = await res.text();
  await writeFile(join(root, 'dict', local), body);
  console.log(`${local}  ${body.length} bytes`);
}