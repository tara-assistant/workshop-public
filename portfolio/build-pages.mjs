// Pages deploys only the reviewed public bundle, never the source checkout.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSafe, validatePublicCatalog } from './release-inputs.mjs';

const projectDir = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(projectDir, '..');

async function listFiles(root, prefix = '') {
  const files = [];
  for (const entry of await readdir(resolve(root, prefix), { withFileTypes: true })) {
    if (entry.isSymbolicLink() || !(entry.isFile() || entry.isDirectory())) throw new Error('Unexpected deployment entry.');
    if (entry.isDirectory()) files.push(...await listFiles(root, `${prefix}${entry.name}/`));
    else files.push(prefix + entry.name);
  }
  return files.sort();
}

export async function buildPages(out = 'dist') {
  const outputRoot = resolve(repositoryRoot, out);
  const result = execFileSync(process.execPath, [resolve(projectDir, 'build.mjs'), '--out', outputRoot], { cwd: repositoryRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.trim()) console.log(result.trim());
  const catalog = JSON.parse((await readSafe(repositoryRoot, resolve(projectDir, 'projects.json'))).toString('utf8'));
  const expected = [...validatePublicCatalog(catalog, repositoryRoot, projectDir)].sort();
  assert.deepEqual(await listFiles(outputRoot), expected, 'Unexpected file in public deployment bundle.');
  console.log(`Pages bundle verified: ${expected.length} allowlisted files.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1])) throw new Error('Usage: node portfolio/build-pages.mjs [--out <new-public-output>].');
  await buildPages(args[1] || 'dist');
}
