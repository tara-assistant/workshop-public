import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scan, sharedUiAssets, sharedUiSources, validatePublicCatalog } from './release-inputs.mjs';

const projectDir = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(projectDir, '..');
const catalog = JSON.parse(await readFile(resolve(projectDir, 'projects.json'), 'utf8'));

test('catalog has the exact reviewed source roots and content allowlist', () => {
  const files = [...validatePublicCatalog(catalog, repositoryRoot, projectDir)];
  assert.equal(files.length, 95);
  assert(files.includes('favicon.svg'));
  assert.deepEqual(catalog.projects.map(item => item.sourceRoot), [
    'tools/trip-planner', 'demos/photon-foundry', 'demos/mars-roundtrip',
    'demos/solar-explore', 'demos/sig-fft-generator', 'demos/signalos-demo', 'games/neon-breaker', 'games/voxel-city',
    'demos/camera-lens', 'demos/humanoid-simulation'
  ]);
  assert(files.includes('sig-fft-generator/index.html'));
  assert(files.includes('sig-fft-generator/fft-core.mjs'));
  assert(!files.some(file => /private|projects\.json|gesture-control-poc/.test(file)));
});

for (const [name, change] of [
  ['reserved Tara route', item => { item.slug = 'tara'; }],
  ['reserved assets route', item => { item.slug = 'assets'; }],
  ['old App Hub input', item => { item.sourceRoot = 'tools/app-hub'; }],
  ['private source', item => { item.sourceRoot = 'private/trip-planner'; }],
  ['nested source', item => { item.sourceRoot = 'demos/a/nested'; }],
  ['absolute source', item => { item.sourceRoot = 'C:/private'; }],
  ['source traversal', item => { item.sourceRoot = 'tools/../private'; }],
  ['unapproved build operation', item => { item.build = 'run-arbitrary-command'; }],
  ['hidden file', item => { item.files.push('.env'); }],
  ['executable', item => { item.files.push('server.py'); }],
  ['file traversal', item => { item.files.push('../private-hub.html'); }],
  ['case collision', item => { item.files.push('INDEX.HTML'); }],
  ['file/directory collision', item => { item.files.push('js/app.js/index.html'); }],
  ['missing entry point', item => { item.files = ['js/app.js']; }],
  ['Windows device', item => { item.files.push('CON.html'); }]
]) {
  test(`reject ${name}`, () => {
    const changed = structuredClone(catalog);
    change(changed.projects[0]);
    assert.throws(() => validatePublicCatalog(changed, repositoryRoot, projectDir));
  });
}

test('reject duplicate routes', () => {
  const changed = structuredClone(catalog);
  changed.projects[1].slug = changed.projects[0].slug;
  assert.throws(() => validatePublicCatalog(changed, repositoryRoot, projectDir));
});

test('credential scanning covers supported encodings', () => {
  for (const sample of ['github_pat_' + 'A'.repeat(24), 'ASIA' + 'A'.repeat(16), '123456789:' + 'a'.repeat(35), '-----BEGIN ENCRYPTED PRIVATE KEY-----']) {
    for (const encoding of ['utf8', 'utf16le', 'latin1']) assert.throws(() => scan(Buffer.from(sample, encoding), 'synthetic fixture'));
  }
  assert.doesNotThrow(() => scan(Buffer.from('Visitors provide their own public token.'), 'privacy copy'));
});

test('compatibility assets retain content-addressed names and integrity', async () => {
  const assets = await sharedUiAssets(repositoryRoot, projectDir);
  assert.deepEqual(assets.map(asset => asset.name), sharedUiSources);
  for (const asset of assets) {
    assert.match(asset.path, /^assets\/[a-z-]+\.[0-9a-f]{16}\.(?:css|mjs)$/);
    assert.equal(asset.integrity, `sha384-${createHash('sha384').update(asset.bytes).digest('base64')}`);
    assert(!asset.bytes.includes(13));
  }
});

test('portfolio favicon is linked and included in the public allowlist', async () => {
  const html = await readFile(resolve(projectDir, 'index.html'), 'utf8');
  const icon = await readFile(resolve(projectDir, 'favicon.svg'), 'utf8');
  assert(html.includes('<link rel="icon" href="/favicon.svg" type="image/svg+xml">'));
  assert.match(icon, /<svg[^>]+viewBox="0 0 64 64"/);
  assert(!icon.includes('href="http:') && !icon.includes('href="https:'));
});

test('portfolio links to the reviewed project routes and has no private CV', async () => {
  const html = await readFile(resolve(projectDir, 'index.html'), 'utf8');
  assert.match(html, /id="tara"/);
  assert.match(html, /https:\/\/github\.com\/tara-assistant\/workshop-public/);
  for (const { slug } of catalog.projects) assert(html.includes(`href="/${slug}/"`), `Missing ${slug} link`);
  assert.doesNotMatch(html, /portfolio-draft-assets|Jihad_Karaki_CV|noindex|nofollow|telegram|field-atlas-prototype|Field Atlas/i);
});
