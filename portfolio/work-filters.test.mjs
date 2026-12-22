import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
const section = html.match(/<ul class="projects rows">([\s\S]*?)<\/ul>/)?.[1];
assert(section, 'Project list must exist');
const rows = [...section.matchAll(/<li ([^>]+)><a href="([^"]+)">\s*<h3>([\s\S]*?)<\/h3>[\s\S]*?<\/a><\/li>/g)].map(match => {
  const [, attrs, href, heading] = match;
  const kind = attrs.match(/data-kind="([^"]+)"/)?.[1];
  const featured = attrs.includes('data-featured="true"') ? 'true' : undefined;
  const title = heading.replace(/<span[\s\S]*?<\/span>/g, '').trim();
  return { dataset: { kind, featured }, href, title, tagged: heading.includes('Built with Tara'), hidden: false };
});
const filterHtml = html.match(/<div class="filters"[^>]*>([\s\S]*?)<\/div>/)?.[1];
assert(filterHtml, 'Filter group must exist');
const buttons = [...filterHtml.matchAll(/<button[^>]*data-filter="([^"]+)"[^>]*>([^<]+)<\/button>/g)].map(([, id, label]) => ({
  dataset: { filter: id }, label, attributes: {},
  setAttribute(name, value) { this.attributes[name] = value; },
  addEventListener(name, handler) { assert.equal(name, 'click'); this.click = handler; }
}));
const script = html.match(/  function selectFilter\(kind\) \{[\s\S]*?  selectFilter\('featured'\);/)?.[0];
assert(script, 'Real filter logic must exist');
const filters = { hidden: true };
const results = { textContent: '' };
vm.runInNewContext(script, { buttons, rows, filters, results, queue() {} });
const visible = () => rows.filter(row => !row.hidden).map(row => row.title);
const choose = id => buttons.find(button => button.dataset.filter === id).click();

const expected = {
  featured: ['TESSERACT', 'MetaEngineers Metaverse', 'ProLifter', 'Solar Explorer', 'Trip Planner'],
  product: ['TESSERACT', 'MetaEngineers Metaverse', 'ProLifter'],
  tool: ['Trip Planner', 'trio-cc', 'my-claude-setup', 'tesseract-benchmark'],
  experiment: ['Solar Explorer', 'Lens Lab', 'Humanoid walk and turn', 'Photon Foundry', 'Earth to Mars', 'SignalOS', 'Signal FFT generator', 'Gesture Control POC'],
  game: ['Neon Breaker', 'Voxel City']
};

test('featured projects are selected by default; categories stay separate', () => {
  assert.deepEqual(buttons.map(button => button.dataset.filter), ['featured', 'product', 'tool', 'experiment', 'game', 'all']);
  assert.equal(filters.hidden, false);
  assert.deepEqual(visible(), expected.featured);
  assert.equal(results.textContent, '5 projects shown');
  for (const [id, titles] of Object.entries(expected)) {
    choose(id);
    assert.deepEqual(visible(), titles, `Wrong rows for ${id}`);
    for (const button of buttons) assert.equal(button.attributes['aria-pressed'], String(button.dataset.filter === id));
  }
  choose('all');
  assert.equal(visible().length, 17);
  assert(!visible().includes('MetaEngineers Hub'));
});

test('collaboration badges and company destination are independent of categories', () => {
  assert.deepEqual(rows.filter(row => row.tagged).map(row => row.title), [
    'Solar Explorer', 'Trip Planner', 'Lens Lab', 'Humanoid walk and turn', 'Photon Foundry',
    'Earth to Mars', 'SignalOS', 'Neon Breaker', 'Voxel City', 'Signal FFT generator', 'Gesture Control POC'
  ]);
  assert.match(html, /id="hub"[\s\S]*?href="https:\/\/docs\.metaengineershub\.com\/"[^>]*>Read company notes/);
  for (const route of ['/trip-planner/', '/solar-explore/', '/voxel-city/']) assert(rows.some(row => row.href === route));
});
