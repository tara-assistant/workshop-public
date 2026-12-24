import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
const readme = (await readFile(new URL('../README.md', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const requestedIntro = `In 2026, I (@karakijihad) built my own AI agent, Tara. We work together on research, writing, code and testing. I decide what to pursue and what to share.

Tara runs on TESSERACT (https://tesseract.metaengineershub.com), the system I'm building. From there, Tara writes the code, tests it, publishes it and manages this repository.

`;
assert.ok(readme.startsWith(requestedIntro), 'README must start with the requested introduction');
assert.ok(readme.slice(requestedIntro.length).startsWith('# Public Workshop\n'), 'existing README notes must follow the new introduction');

const section = html.match(/<ul class="projects rows">([\s\S]*?)<\/ul>/)?.[1];
assert(section, 'Project list must exist');
const parsedRows = [...section.matchAll(/<li ([^>]+)><a href="([^"]+)">\s*<h3>([\s\S]*?)<\/h3>[\s\S]*?<\/a><\/li>/g)].map(match => {
  const [, attrs, href, heading] = match;
  const kind = attrs.match(/data-kind="([^"]+)"/)?.[1];
  const featured = attrs.includes('data-featured="true"') ? 'true' : undefined;
  const metadata = heading.match(/<span class="ai-tag" data-model="([^"]+)" data-effort="([^"]+)">Built with Tara<\/span>/);
  const title = heading.replace(/<[^>]*>/g, '').replace('Built with Tara', '').replace(/&amp;/g, '&').trim();
  return { dataset: { kind, featured }, href, title, tagged: Boolean(metadata), model: metadata?.[1], effort: metadata?.[2] };
});
const filterHtml = html.match(/<div class="filters"[^>]*>([\s\S]*?)<\/div>/)?.[1];
assert(filterHtml, 'Filter group must exist');
const buttonDefinitions = [...filterHtml.matchAll(/<button[^>]*data-filter="([^"]+)"[^>]*>([^<]+)<\/button>/g)].map(([, id, label]) => ({ id, label }));
const script = html.match(/  function selectFilter\(kind\) \{[\s\S]*?  selectFilter\(initialFilterFromQuery\(window\.location\.search\)\);/)?.[0];
assert(script, 'Real filter logic and query initialization must exist');
const creditRenderer = html.match(/  function renderAiCredits\(\) \{[\s\S]*?\n  \}/m)?.[0];
assert(creditRenderer, 'Tagged projects must render their model and effort');
assert.match(html, /filters\.hidden = false;\s*renderAiCredits\(\);/);

function createRuntime(search = '') {
  const rows = parsedRows.map(project => {
    const row = { ...project, dataset: { ...project.dataset }, hidden: false };
    row.querySelector = selector => selector === '.ai-tag' && row.tagged ? {} : null;
    return row;
  });
  const buttons = buttonDefinitions.map(({ id, label }) => ({
    dataset: { filter: id }, label, attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, handler) { assert.equal(name, 'click'); this.click = handler; }
  }));
  const filters = { hidden: true };
  const results = { textContent: '' };
  vm.runInNewContext(script, { buttons, rows, filters, results, renderAiCredits() {}, queue() {}, URLSearchParams, window: { location: { search } } });
  return {
    rows, buttons, filters, results,
    visible: () => rows.filter(row => !row.hidden).map(row => row.title),
    choose: id => buttons.find(button => button.dataset.filter === id).click()
  };
}

function renderCredits(entries) {
  const tags = entries.map(({ model, effort }) => ({
    dataset: { model, effort },
    replaceWith(wrapper) { this.wrapper = wrapper; }
  }));
  const document = {
    querySelectorAll(selector) { assert.equal(selector, '.ai-tag'); return tags; },
    createElement(tagName) { return { tagName, children: [], append(...nodes) { this.children.push(...nodes); } }; }
  };
  vm.runInNewContext(`${creditRenderer}\nrenderAiCredits();`, { document });
  return tags.map(tag => tag.wrapper);
}

const expected = {
  featured: ['TESSERACT', 'MetaEngineers Metaverse', 'ProLifter', 'BRUTALISM & BOTANY', 'Foundry Engine Lab', 'Pelagic', 'The Pelican Ride', 'Solar Explorer', 'Trip Planner'],
  tara: ['BRUTALISM & BOTANY', 'Foundry Engine Lab', 'Pelagic', 'The Pelican Ride', 'Solar Explorer', 'Trip Planner', 'Lens Lab', 'Humanoid walk and turn', 'Photon Foundry', 'Earth to Mars', 'SignalOS', 'Neon Breaker', 'Voxel City', 'Signal FFT generator', 'Little Elsewhere', 'Orbital Debris Audit', 'Gesture Control POC'],
  product: ['TESSERACT', 'MetaEngineers Metaverse', 'ProLifter'],
  tool: ['Trip Planner', 'trio-cc', 'my-claude-setup', 'tesseract-benchmark'],
  experiment: ['BRUTALISM & BOTANY', 'Foundry Engine Lab', 'Pelagic', 'The Pelican Ride', 'Solar Explorer', 'Lens Lab', 'Humanoid walk and turn', 'Photon Foundry', 'Earth to Mars', 'SignalOS', 'Signal FFT generator', 'Little Elsewhere', 'Orbital Debris Audit', 'Gesture Control POC'],
  game: ['Neon Breaker', 'Voxel City']
};

test('Featured is first and remains the default; categories stay separate', () => {
  const runtime = createRuntime();
  assert.deepEqual(runtime.buttons.map(button => button.dataset.filter), ['featured', 'tara', 'product', 'tool', 'experiment', 'game', 'all']);
  assert.equal(runtime.filters.hidden, false);
  assert.deepEqual(runtime.visible(), expected.featured);
  assert.equal(runtime.results.textContent, '9 projects shown');
  for (const [id, titles] of Object.entries(expected)) {
    runtime.choose(id);
    assert.deepEqual(runtime.visible(), titles, `Wrong rows for ${id}`);
    for (const button of runtime.buttons) assert.equal(button.attributes['aria-pressed'], String(button.dataset.filter === id));
  }
  runtime.choose('all');
  assert.equal(runtime.visible().length, 23);
  assert(!runtime.visible().includes('MetaEngineers Hub'));
});

test('the Tara permalink selects its tab and new labelled projects join automatically', () => {
  const runtime = createRuntime('?work=tara');
  assert.deepEqual(runtime.visible(), expected.tara);
  assert.equal(runtime.results.textContent, '17 projects shown');
  assert.equal(runtime.buttons.find(button => button.dataset.filter === 'tara').attributes['aria-pressed'], 'true');

  const future = { title: 'Future project', dataset: { kind: 'experiment' }, tagged: true, hidden: false,
    querySelector(selector) { return selector === '.ai-tag' ? {} : null; } };
  const untagged = { title: 'Unlabelled project', dataset: { kind: 'experiment' }, tagged: false, hidden: false,
    querySelector() { return null; } };
  runtime.rows.push(future, untagged);
  runtime.choose('tara');
  assert.deepEqual(runtime.visible(), [...expected.tara, 'Future project']);
  assert.equal(runtime.results.textContent, '18 projects shown');
});

test('every Tara label shows its model and effort, including future tagged projects', () => {
  const tagged = parsedRows.filter(row => row.tagged);
  assert.equal(tagged.length, 17);
  assert(tagged.every(row => row.model === 'GPT-6 Luna' && row.effort === 'high effort'));

  const rendered = renderCredits(tagged);
  assert.equal(rendered.length, 17);
  assert.equal(rendered[0].className, 'ai-credit');
  assert.equal(rendered[0].children[1].className, 'ai-meta');
  assert.equal(rendered[0].children[1].textContent, 'GPT-6 Luna, high effort.');

  const future = renderCredits([{ model: 'Future Model', effort: 'medium effort' }]);
  assert.equal(future[0].children[1].textContent, 'Future Model, medium effort.');
});

test('collaboration badges, TESSERACT copy and company destination are present', () => {
  assert.deepEqual(parsedRows.filter(row => row.tagged).map(row => row.title), expected.tara);
  assert.match(html, /id="tesseract"[\s\S]*?Tara runs on it, and every project marked “Built with Tara” was made there\./);
  assert.match(html, /id="hub"[\s\S]*?href="https:\/\/docs\.metaengineershub\.com\/"[^>]*>Read company notes/);
  for (const route of ['/trip-planner/', '/solar-explore/', '/voxel-city/']) assert(parsedRows.some(row => row.href === route));
});
