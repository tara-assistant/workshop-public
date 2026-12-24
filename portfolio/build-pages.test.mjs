import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPages } from './build-pages.mjs';
import { fixedPublicFiles, validatePublicCatalog } from './release-inputs.mjs';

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

test('Pages bundle contains only the portfolio, Tara route and catalogued project files', async () => {
  const tempRoot = await mkdtemp(resolve(repositoryRoot, '.portfolio-pages-test-'));
  const outputRoot = resolve(tempRoot, 'bundle');
  try {
    await buildPages(outputRoot);
    const catalog = JSON.parse(await readFile(resolve(projectDir, 'projects.json'), 'utf8'));
    const expected = [...validatePublicCatalog(catalog, repositoryRoot, projectDir)].sort();
    assert.deepEqual(fixedPublicFiles, ['index.html', 'favicon.svg', 'tara/index.html']);
    assert.deepEqual(await listFiles(outputRoot), expected);
    assert.equal(await readFile(resolve(outputRoot, 'index.html'), 'utf8'), await readFile(resolve(projectDir, 'index.html'), 'utf8'));
    assert.equal(await readFile(resolve(outputRoot, 'favicon.svg'), 'utf8'), await readFile(resolve(projectDir, 'favicon.svg'), 'utf8'));
    assert.equal(await readFile(resolve(outputRoot, 'tara/index.html'), 'utf8'), await readFile(resolve(projectDir, 'tara.html'), 'utf8'));
    await assert.rejects(readdir(resolve(outputRoot, 'assets')), { code: 'ENOENT' });
    await readFile(resolve(outputRoot, 'orbital-debris-audit/Q4_Orbital_Debris_Satellite_Telemetry_Analysis.pdf'));
    await assert.rejects(readFile(resolve(outputRoot, 'orbital-debris-audit/generate_orbital_audit.py')), { code: 'ENOENT' });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
