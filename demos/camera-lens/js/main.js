// main.js: Lens lab application. Wires the three.js scene, the ray tracer (src/optics.mjs via src/model.mjs), the HUD and the controls.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildLens } from '../src/optics.mjs';
import { makeSystem, readouts, PRESCRIPTIONS, F_STOPS, INFINITY_MM, focusOn, setFNumber, spotDiagram, objectPointAt, paraxialImageBehindLast, LAMBDA } from '../src/model.mjs';
import { buildLensModel, PART_INFO } from './lensmesh.js';
import { RayLayer, makeBundles } from './rays.js';
import { Labels } from './labels.js';
import { drawSpot, niceWindow } from './spot.js';

const $ = (s, r = document) => r.querySelector(s);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isCompact = () => window.matchMedia('(max-width: 760px)').matches;

// ------------------------------------------------------------------ state
const state = { lens: 'normal', N: 2.8, subjectMm: 2000, focusMm: 2000, explode: 0, cut: true, rays: true, labels: true, selected: null };
const PIXEL_UM = 6;

function sliderToMm(v) { v = Number(v); return v >= 100 ? INFINITY_MM : Math.round(500 * 10 ** (v / 50)); }
function mmToSlider(mm) { return mm >= 4e4 ? 100 : Math.round(50 * Math.log10(mm / 500)); }
function fmtDist(mm) { return mm >= 4e4 ? '\u221e' : mm < 10000 ? `${(mm / 1000).toFixed(mm < 2000 ? 2 : 1)} m` : `${(mm / 1000).toFixed(0)} m`; }

// ------------------------------------------------------------------ renderer and scene
const canvas = $('#gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.localClippingEnabled = true;
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.85;

const camera = new THREE.PerspectiveCamera(30, 1, 1, 4000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = !reduceMotion;
controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.8;
controls.zoomSpeed = 0.8;
controls.screenSpacePanning = true;
controls.minPolarAngle = 0.15; controls.maxPolarAngle = Math.PI - 0.15;

// lights: soft key with shadow, cool rim, warm fill
const key = new THREE.DirectionalLight(0xfff3e0, 2.4);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.bias = -0.0004; key.shadow.normalBias = 0.4; key.shadow.radius = 5;
scene.add(key, key.target);
const rim = new THREE.DirectionalLight(0x7fc4ff, 1.5); rim.position.set(-150, 80, -160); scene.add(rim);
const fill = new THREE.DirectionalLight(0xffc89a, 0.55); fill.position.set(120, -30, 90); scene.add(fill);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.ShadowMaterial({ opacity: 0.38 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
scene.add(ground);
const rig = new THREE.Group(); scene.add(rig); // lens and rays live in the rig; on a portrait phone it turns the optical axis to run top to bottom
const floorGlow = new THREE.Mesh(new THREE.CircleGeometry(300, 96), new THREE.MeshBasicMaterial({ map: radialTexture(), transparent: true, depthWrite: false }));
floorGlow.rotation.x = -Math.PI / 2; scene.add(floorGlow);
function radialTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'); const r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  r.addColorStop(0, 'rgba(70,110,170,0.30)'); r.addColorStop(0.55, 'rgba(40,70,120,0.08)'); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

const clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
const clipPlanes = [clipPlane];

// ------------------------------------------------------------------ lens + rays
let sys = null, geoLens = null, model = null, rays = null, labels = null, scale = 1, xStart = -100;
let viewTarget = new THREE.Vector3();
const subjTag = document.createElement('div');
subjTag.className = 'lab subj'; subjTag.style.pointerEvents = 'none';
$('#labels').appendChild(subjTag);

const LABEL_ITEMS = [
  { id: 'A', short: 'Front group', sub: 'positive meniscus', side: 'top' },
  { id: 'B', short: 'Doublet B', sub: 'crown + flint', side: 'top' },
  { id: 'stop', short: 'Aperture stop', sub: '9-blade iris', side: 'bottom' },
  { id: 'C', short: 'Doublet C', sub: 'flint + crown', side: 'bottom' },
  { id: 'D', short: 'Rear group', sub: 'biconvex', side: 'top' },
  { id: 'focus', short: 'Focus ring', sub: 'helicoid', side: 'bottom' },
  { id: 'mount', short: 'Bayonet mount', sub: 'fixed to body', side: 'top' },
  { id: 'sensor', short: 'Sensor stack', sub: 'filter + silicon', side: 'bottom' },
];

function loadLens(lensKey) {
  if (model) { rig.remove(model.root); model.dispose(); }
  if (rays) { rig.remove(rays.group); rays.dispose(); }
  state.lens = lensKey;
  sys = makeSystem({ lens: lensKey, fNumber: state.N, focusMm: state.focusMm });
  const pres = PRESCRIPTIONS[lensKey];
  geoLens = buildLens(pres, { fNumber: state.N });
  scale = geoLens.par.efl / 50;
  model = buildLensModel({ sensor: pres.sensor, surfaces: geoLens.surfaces }, { clipPlanes, scale });
  rig.add(model.root);
  xStart = geoLens.surfaces[0].x - 56 * scale;
  rays = new RayLayer({ scale, resolution: new THREE.Vector2(canvas.width, canvas.height) });
  rig.add(rays.group);
  rays.animate = !reduceMotion;
  $('#lensName').textContent = pres.name;
  viewTarget.set(geoLens.surfaces[0].x * 0.55 + 4 * scale, 0, 0);
  const gy = -(model.bounds.radius + 14 * scale);
  ground.position.y = gy; floorGlow.position.y = gy + 0.05;
  key.position.set(viewTarget.x - 70 * scale, 190 * scale, 120 * scale);
  key.target.position.copy(viewTarget);
  const sc = 160 * scale; key.shadow.camera.left = -sc; key.shadow.camera.right = sc; key.shadow.camera.top = sc; key.shadow.camera.bottom = -sc; key.shadow.camera.near = 10; key.shadow.camera.far = 600 * scale; key.shadow.camera.updateProjectionMatrix();
  controls.minDistance = 40 * scale; controls.maxDistance = 1500 * scale;
  labels?.els.forEach(({ el, path, dot }) => { el.remove(); path.remove(); dot.remove(); });
  labels = new Labels({ container: $('#labels'), svg: $('#leaders'), items: LABEL_ITEMS, onSelect: (id) => select(id === state.selected ? null : id) });
  labels.setVisible(state.labels);
  labels.select(state.selected);
  refreshTrace({ best: true });
}

let traceTimer = 0, pendingBest = true, pendingRefocus = true;
function scheduleTrace(best = false, refocus = true) {
  pendingBest = pendingBest || best; pendingRefocus = pendingRefocus || refocus;
  if (traceTimer) return;
  traceTimer = setTimeout(() => { traceTimer = 0; refreshTrace({ best: pendingBest, refocus: pendingRefocus }); pendingBest = false; pendingRefocus = false; }, 40);
}

function refreshTrace({ best = true, refocus = true } = {}) {
  setFNumber(sys.lens, state.N);
  // moving only the subject must not move the lens: the focus ring stays where the focus distance put it
  if (refocus) focusOn(sys.lens, state.focusMm, { best });
  const lens = sys.lens;
  // model: iris opening equals the tracer's stop radius; lens unit slides by the traced focus extension
  model.setIris(lens.surfaces.find((s) => s.stop).semi);
  model.setExtension(lens.extension);
  model.setFocusAngle(-lens.extension * 0.42);
  // HUD numbers: the same tracer
  const ro = readouts(sys, state.subjectMm);
  const fieldDeg = (ro.fovDeg / 2) * 0.72;
  // rays
  const bundles = makeBundles(lens, state.subjectMm, fieldDeg);
  rays.trace(lens, bundles, { xStart, beyond: 0 });
  rays.updatePositions(model, state.explode);
  rays.setVisible(state.rays);
  // spot diagrams (RGB)
  const spA = spotDiagram(lens, bundles[0].objectPoint, { rings: 6, lambdas: [LAMBDA.red, LAMBDA.green, LAMBDA.blue] });
  const spE = spotDiagram(lens, bundles[1].objectPoint, { rings: 6, lambdas: [LAMBDA.red, LAMBDA.green, LAMBDA.blue] });
  const maxR = (sp) => Math.max(...sp.hits.map((h) => Math.hypot(h.y - sp.centroid[0], h.z - sp.centroid[1]) * 1000));
  // the plot window contains every traced hit (nothing is cropped silently)
  const win = niceWindow(Math.max(maxR(spA), maxR(spE), 10));
  drawSpot($('#spotAxis'), spA.hits, spA.centroid, win, { pixelPitchUm: PIXEL_UM });
  drawSpot($('#spotEdge'), spE.hits, spE.centroid, win, { pixelPitchUm: PIXEL_UM });
  const um = (v) => (v < 10 ? v.toFixed(1) : v.toFixed(0));
  $('#rmsAxis').textContent = `${um(spA.geo * 1000)} \u00b5m`;
  $('#rmsEdge').textContent = `${um(spE.geo * 1000)} \u00b5m`;
  $('#roF').textContent = `${ro.efl.toFixed(1)} mm`;
  $('#roN').textContent = `f/${state.N}`;
  $('#roE').textContent = `${ro.entrancePupil.toFixed(1)} mm`;
  $('#roV').textContent = `${ro.fovDeg.toFixed(1)}\u00b0`;
  $('#roFocus').textContent = fmtDist(state.focusMm);
  $('#roBlur').textContent = `${um(ro.blurGeoUm)} \u00b5m \u00b7 ${(ro.blurGeoUm / PIXEL_UM).toFixed(1)} px`;
  // defocus note (where the image of the subject forms relative to the sensor)
  const delta = paraxialImageBehindLast(lens, state.subjectMm) - paraxialImageBehindLast(lens, state.focusMm); // + = the subject would focus behind the sensor
  const note = $('#focusNote');
  if (Math.abs(delta) < 0.03) { note.textContent = 'In focus: the subject\u2019s rays meet on the sensor.'; note.classList.remove('warn'); }
  else { note.textContent = `Out of focus: the subject\u2019s image forms ${Math.abs(delta).toFixed(2)} mm ${delta > 0 ? 'behind' : 'in front of'} the sensor.`; note.classList.add('warn'); }
  subjTag.innerHTML = `<span>from the scene \u00b7 subject ${fmtDist(state.subjectMm)} away</span>`;
  state.readouts = ro;
  window.dispatchEvent(new CustomEvent('lens:traced'));
}

// ------------------------------------------------------------------ selection
function select(id) {
  state.selected = id;
  model.setHighlight(id);
  labels.select(id);
  if (!id) { if (!tour.active && infoVisible()) hideInfo(); return; }
  const info = PART_INFO[id];
  showInfo(info.title, info.text, false);
}
function infoVisible() { return !$('#info').classList.contains('hidden'); }
function showInfo(title, text, nav) {
  $('#infoTitle').textContent = title; $('#infoText').textContent = text; $('#tourNav').classList.toggle('hidden', !nav);
  const was = infoVisible();
  $('#info').classList.remove('hidden');
  relayout();
}
function hideInfo() { $('#info').classList.add('hidden'); relayout(); }
function relayout() { onResize(); refit(true); }
function refit(animate) {
  if (!model || !isFinite(controls.target.x)) return;
  const dir = (camTween ? camTween.toPos.clone().sub(camTween.toTarget) : camera.position.clone().sub(controls.target)).normalize();
  const p = viewPose('front3q', state.explode, dir);
  tweenCamera(p.pos, p.target, animate ? 600 : 0);
}
$('#infoClose').addEventListener('click', () => { if (tour.active) tour.active = false; state.selected = null; model.setHighlight(null); labels.select(null); hideInfo(); });

// click to pick on the model
const ray = new THREE.Raycaster();
let down = null;
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  down = null;
  if (moved > 5) return;
  const r = canvas.getBoundingClientRect();
  const m = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(m, camera);
  const hits = ray.intersectObjects(model.pickables, false).filter((h) => h.object.visible);
  // clipped half is not pickable
  const hit = hits.find((h) => !state.cut || h.point.z <= 0.01);
  select(hit ? hit.object.userData.partId : null);
});

// ------------------------------------------------------------------ controls wiring
function setExplode(v, { quiet = false } = {}) {
  state.explode = v; model.setExplode(v); rays.updatePositions(model, v);
  $('#explode').value = Math.round(v * 100); $('#explodeOut').textContent = `${Math.round(v * 100)}%`;
  void quiet;
}
function setCut(on) {
  state.cut = on; clipPlane.constant = on ? 0 : 1e6; $('#cut').checked = on; model.setSection(on);
  applyShell();
}
function applyShell() {
  // when rays are on and the shell is solid they would be hidden inside the barrel: ghost the shell
  model.setShell(state.rays && !state.cut ? 0.14 : 1);
}
function setRays(on) { state.rays = on; rays.setVisible(on); $('#rays').checked = on; applyShell(); }
function setLabels(on) { state.labels = on; labels.setVisible(on); $('#labelsToggle').checked = on; }
function setN(n, { best = true } = {}) { state.N = n; markStops(); $('#nOut').textContent = `f/${n}`; scheduleTrace(best); }
function setSubject(mm) { state.subjectMm = mm; $('#subject').value = mmToSlider(mm); $('#subjOut').textContent = fmtDist(mm); scheduleTrace(false, false); }
function setFocus(mm, best = false) { state.focusMm = mm; $('#focus').value = mmToSlider(mm); $('#focusOut').textContent = fmtDist(mm); scheduleTrace(best); }
function markStops() { document.querySelectorAll('#stopSeg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.n) === state.N)); }

const stopSeg = $('#stopSeg');
F_STOPS.forEach((n) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.n = n; b.textContent = n; b.setAttribute('aria-label', `f/${n}`); b.addEventListener('click', () => setN(n)); stopSeg.appendChild(b); });

$('#explode').addEventListener('input', (e) => { exploding = null; setExplode(Number(e.target.value) / 100); refit(false); });
$('#spotsBtn').addEventListener('click', () => { const on = !$('#hud').classList.contains('show-spots'); $('#hud').classList.toggle('show-spots', on); $('#spotsBtn').setAttribute('aria-expanded', String(on)); $('#spotsBtn').textContent = on ? 'Close' : 'Sensor view'; });
$('#cut').addEventListener('change', (e) => setCut(e.target.checked));
$('#rays').addEventListener('change', (e) => setRays(e.target.checked));
$('#labelsToggle').addEventListener('change', (e) => setLabels(e.target.checked));
$('#subject').addEventListener('input', (e) => setSubject(sliderToMm(e.target.value)));
$('#focus').addEventListener('input', (e) => setFocus(sliderToMm(e.target.value)));
$('#focus').addEventListener('change', (e) => setFocus(sliderToMm(e.target.value), true));
$('#af').addEventListener('click', () => setFocus(state.subjectMm, true));
document.querySelectorAll('#lensSeg button').forEach((b) => b.addEventListener('click', () => switchLens(b.dataset.lens)));
document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => preset(b.dataset.preset)));

function switchLens(key) {
  if (key === state.lens) return;
  loadLens(key);
  setExplode(state.explode); setCut(state.cut); setRays(state.rays);
  document.querySelectorAll('#lensSeg button').forEach((x) => x.classList.toggle('on', x.dataset.lens === key));
  frameCamera(false);
}
function preset(name) {
  if (name === 'near') { setSubject(600); setFocus(600, true); }
  else if (name === 'far') { setSubject(INFINITY_MM); setFocus(INFINITY_MM, true); }
  else if (name === 'wideopen') setN(2.8);
  else if (name === 'stopped') setN(11);
}

// ------------------------------------------------------------------ camera
let camTween = null;
const vo = { cx: 0, cy: 0, tx: 0, ty: 0, w: 0, h: 0, init: false };
// Camera poses are directions; the distance is solved so the whole subject (rays, lens, sensor) fits the free area.
const POSES = {
  front3q: { dir: [0.34, 0.30, 1] },
  side: { dir: [0.0, 0.06, 1] },
  exploded: { dir: [0.46, 0.26, 1] },
  iris: { dir: [0.62, 0.26, 1], focus: 'stop' },
  rear: { dir: [0.78, 0.3, 0.8] },
  top: { dir: [0.0, 1, 0.08] },
};
function viewPose(name, explode = state.explode, dirOverride = null) {
  const s = scale, P = POSES[name], stopX = geoLens.surfaces.find((q) => q.stop).x;
  const e = explode;
  let x0 = (state.rays && !(isCompact() && e > 0.3) ? xStart : geoLens.surfaces[0].x - 14 * s) + model.offsets.A * model.step * e - 2 * s, x1 = 7 * s + model.offsets.sensor * model.step * e;
  let r = model.bounds.radius * 1.04;
  if (P.focus === 'stop') { x0 = stopX - 30 * s; x1 = stopX + 30 * s; r = model.bounds.radius * 0.9; }
  rig.updateMatrixWorld(true);
  const target = new THREE.Vector3((x0 + x1) / 2, 0, 0).applyMatrix4(rig.matrixWorld);
  const dir = dirOverride ? dirOverride.clone() : new THREE.Vector3(...P.dir).normalize().applyQuaternion(rig.quaternion);
  const f = freeRect();
  const m = isCompact() ? 10 : 26;
  const pts = [];
  for (const x of [x0, x1]) for (const y of [-r, r]) for (const z of [-r, r]) pts.push(new THREE.Vector3(x, y, z).applyMatrix4(rig.matrixWorld));
  const cam = camera.clone();
  const W = window.innerWidth, H = window.innerHeight;
  cam.setViewOffset(W, H, vo.tx, vo.ty, W, H); cam.updateProjectionMatrix();
  const fits = (d) => {
    cam.position.copy(target).addScaledVector(dir, d); cam.up.set(0, 1, 0); cam.lookAt(target); cam.updateMatrixWorld(true);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    for (const p of pts) {
      const q = p.clone().project(cam);
      const px = (q.x * 0.5 + 0.5) * W, py = (-q.y * 0.5 + 0.5) * H;
      if (px < f.left + m || px > f.right - m || py < f.top + m || py > f.bottom - m) return false;
    }
    return true;
  };
  let lo = 40 * s, hi = 1400 * s;
  for (let i = 0; i < 28; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
  const d = Math.min(Math.max(hi, controls.minDistance * 1.02), controls.maxDistance * 0.98);
  return { pos: target.clone().addScaledVector(dir, d), target };
}
function frameCamera(animate = true, name = 'front3q', explode = state.explode) {
  const p = viewPose(name, explode);
  tweenCamera(p.pos, p.target, animate ? 1100 : 0);
}
function tweenCamera(toPos, toTarget, ms) {
  if (ms <= 0 || reduceMotion) { camera.position.copy(toPos); controls.target.copy(toTarget); controls.update(); camTween = null; return; }
  camTween = { t0: performance.now(), ms, fromPos: camera.position.clone(), toPos, fromTarget: controls.target.clone(), toTarget };
}
function stepTween(now) {
  if (!camTween) return;
  const k = Math.min(1, (now - camTween.t0) / camTween.ms), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
  camera.position.lerpVectors(camTween.fromPos, camTween.toPos, e);
  controls.target.lerpVectors(camTween.fromTarget, camTween.toTarget, e);
  if (k >= 1) camTween = null;
}

// ------------------------------------------------------------------ tour
const TOUR = [
  { title: 'A lens is a stack of glass that bends light to a point', text: 'Six glass elements in four groups. Light from the subject enters the front group, is bent by every surface, and lands on the sensor at the far end. The rays you see are traced with Snell\u2019s law through each real surface of this lens. Amber rays come from a point on the optical axis, blue rays from a point off to the side; the small colour differences between wavelengths show up in the Sensor view (on a phone, tap Sensor view).', run: () => { setExplode(0, { quiet: true }); setCut(true); setRays(true); setN(2.8); setSubject(2000); setFocus(2000, true); frameCamera(true, 'front3q'); } },
  { title: 'Exploded: what is inside', text: 'Dragging the Explode slider separates the groups along the optical axis. Doublets B and C each glue a crown and a flint element so colour errors cancel. Click any part for what it does. Rays stay attached to their surfaces.', run: () => { animateExplode(1); frameCamera(true, 'exploded', 1); } },
  { title: 'Aperture: the iris shapes the cone of light', text: 'The iris decides how wide a cone each sensor point receives. Watch the blades close from f/2.8 to f/11: the rays at the rim disappear, the entrance pupil shrinks to f/N, and the spot on the sensor gets smaller because the worst rays are gone.', run: () => { animateExplode(0); setCut(true); frameCamera(true, 'iris'); setN(2.8); setTimeout(() => { if (tour.active && tour.i === 2) setN(11); }, 1400); } },
  { title: 'Focus: where the image forms', text: 'Focus slides the whole lens unit towards or away from the sensor. Here the lens is focused at 1 m while the subject is 3 m away: the rays cross in front of the sensor and spread into a blur circle (see the Sensor view). Press Autofocus on subject to bring it back.', run: () => { setN(2.8); setSubject(3000); setFocus(1000, true); frameCamera(true, 'side'); } },
  { title: 'Focal length: wide against tele', text: 'The same optical design scaled to 35, 50 and 85 mm. A longer focal length gives a narrower field of view and a longer lens. Watch the field of view in the readout change from about 54 degrees to 24 degrees.', run: () => { setFocus(state.subjectMm, true); switchLens('tele'); frameCamera(true, 'front3q'); } },
];
const tour = { active: false, i: 0,
  start() { this.active = true; this.i = 0; this.show(); },
  show() { const s = TOUR[this.i]; state.selected = null; model.setHighlight(null); labels.select(null); $('#tourStep').textContent = `${this.i + 1} / ${TOUR.length}`; showInfo(s.title, s.text, true); s.run(); $('#tourPrev').disabled = this.i === 0; $('#tourNext').textContent = this.i === TOUR.length - 1 ? 'Finish' : 'Next'; },
  next() { if (this.i >= TOUR.length - 1) { this.stop(); return; } this.i++; this.show(); },
  prev() { if (this.i > 0) { this.i--; this.show(); } },
  stop() { this.active = false; $('#tourNav').classList.add('hidden'); hideInfo(); },
};
$('#tourBtn').addEventListener('click', () => { if (isCompact()) openSheet(false); tour.start(); });
$('#tourNext').addEventListener('click', () => tour.next());
$('#tourPrev').addEventListener('click', () => tour.prev());
let exploding = null;
function animateExplode(to) {
  if (reduceMotion) { setExplode(to); return; }
  exploding = { from: state.explode, to, t0: performance.now(), ms: 1300 };
}
function stepExplode(now) {
  if (!exploding) return;
  const k = Math.min(1, (now - exploding.t0) / exploding.ms), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
  setExplode(exploding.from + (exploding.to - exploding.from) * e);
  if (k >= 1) exploding = null;
}

// ------------------------------------------------------------------ panel / sheet (phone)
const panel = $('#panel');
function openSheet(open) {
  panel.classList.toggle('collapsed', !open);
  document.documentElement.style.setProperty('--sheet-h', `${panel.offsetHeight}px`);
  onResize();
  if (model) refit(true);
}
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => {
  const t = b.dataset.tab;
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.sec').forEach((s) => s.classList.toggle('on', s.dataset.tab === t));
  openSheet(true);
}));
$('#sheetHandle').addEventListener('click', () => openSheet(panel.classList.contains('collapsed')));
$('#sheetHandle').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSheet(panel.classList.contains('collapsed')); } });
$('#modelChip').addEventListener('click', () => { document.querySelector('#tabs [data-tab=model]').click(); if (!isCompact()) document.querySelector('#tab-model').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
function syncPanelMode() {
  if (isCompact()) {
    if (!document.querySelector('.sec.on')) document.querySelector('.sec[data-tab=view]').classList.add('on');
  } else { document.querySelectorAll('.sec').forEach((s) => s.classList.remove('on')); panel.classList.remove('collapsed'); }
}

// ------------------------------------------------------------------ resize
function freeRect() {
  const w = window.innerWidth, h = window.innerHeight;
  if (isCompact()) {
    const sheet = panel.classList.contains('collapsed') ? (document.querySelector('#tabs').offsetHeight + 28) : panel.offsetHeight;
    const infoTop = infoVisible() ? $('#info').getBoundingClientRect().top - 8 : Infinity;
    return { left: 8, right: w - 8, top: 172, bottom: Math.min(h - sheet - 12, infoTop), w, h, sheet };
  }
  const pw = panel.offsetWidth + 32;
  const hudH = $('#hud').offsetHeight;
  const infoH = infoVisible() ? $('#info').offsetHeight + 14 : 0;
  return { left: 16, right: w - pw, top: 78 + infoH, bottom: h - hudH - 34, w, h, sheet: 0, pw };
}
function onResize() {
  syncPanelMode();
  const portrait = isCompact();
  rig.rotation.z = portrait ? -Math.PI / 2 : 0; rig.updateMatrixWorld(true);
  ground.visible = floorGlow.visible = !portrait;
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  const f = freeRect();
  camera.aspect = w / h;
  const compact = isCompact();
  // keep the lens centred in the free area: shift the projection window
  const cx = (f.left + f.right) / 2, cy = (f.top + f.bottom) / 2;
  vo.tx = w / 2 - cx; vo.ty = h / 2 - cy;
  if (!vo.init || reduceMotion || vo.w !== w || vo.h !== h) { vo.cx = vo.tx; vo.cy = vo.ty; vo.init = true; }
  vo.w = w; vo.h = h;
  camera.setViewOffset(w, h, vo.cx, vo.cy, w, h);
  const tight = compact ? 62 : 0;
  camera.fov = compact ? 38 : 30;
  camera.updateProjectionMatrix();
  void tight;
  rays?.setResolution(new THREE.Vector2(w, h));
  rays?.setPulseScale(h / 900 * renderer.getPixelRatio());
  if (rays) rays.material.linewidth = compact ? 1.2 : 1.5;
  document.documentElement.style.setProperty('--sheet-h', `${isCompact() ? f.sheet : panel.offsetHeight}px`);
}
window.addEventListener('resize', onResize);

// ------------------------------------------------------------------ loop + perf
const perf = { frames: [], avgMs: 0, p95Ms: 0 };
let last = performance.now();
function anchorsWorld() {
  const out = {};
  for (const id of Object.keys(model.anchors)) {
    const v = model.anchors[id].clone();
    v.x += model.parts[id].group.position.x;
    out[id] = v.applyMatrix4(rig.matrixWorld);
  }
  return out;
}
function boundsWorld() {
  const b = model.bounds, e = state.explode;
  const x0 = b.xMin + model.parts.A.group.position.x - 6 * scale, x1 = b.xMax + model.step * 4.6 * e;
  const r = b.radius;
  return [[x0, r], [x0, -r], [x1, r], [x1, -r]].map(([x, y]) => new THREE.Vector3(x, y, 0).applyMatrix4(rig.matrixWorld));
}
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  perf.frames.push(now - last); if (perf.frames.length > 240) perf.frames.shift();
  last = now;
  stepTween(now); stepExplode(now);
  if (Math.abs(vo.cx - vo.tx) + Math.abs(vo.cy - vo.ty) > 0.2) { vo.cx += (vo.tx - vo.cx) * 0.18; vo.cy += (vo.ty - vo.cy) * 0.18; camera.setViewOffset(vo.w, vo.h, vo.cx, vo.cy, vo.w, vo.h); camera.updateProjectionMatrix(); }
  controls.update();
  rays.update(dt);
  // the subject tag sits at the left end of the rays
  renderer.render(scene, camera);
  const f = freeRect();
  labels.update(camera, anchorsWorld(), boundsWorld(), f, isCompact());
  placeSubjTag(f);
  requestAnimationFrame(frame);
}
function placeSubjTag(f) {
  const w = window.innerWidth, h = window.innerHeight;
  const p = new THREE.Vector3(xStart + model.parts.A.group.position.x, 0, 0).applyMatrix4(rig.matrixWorld).project(camera);
  const x = (p.x * 0.5 + 0.5) * w, y = (-p.y * 0.5 + 0.5) * h;
  subjTag.style.display = state.rays && state.labels && !isCompact() ? '' : 'none';
  subjTag.style.left = `${Math.max(f.left, x - 6)}px`; subjTag.style.top = `${y - 54}px`; subjTag.style.transform = 'none';
  // never sit on top of a part label: hide the tag when it would overlap one
  if (subjTag.style.display !== 'none') {
    const t = subjTag.getBoundingClientRect();
    for (const { el } of labels.els.values()) { const b = el.getBoundingClientRect(); if (b.width && Math.min(t.right + 8, b.right) - Math.max(t.left - 8, b.left) > 0 && Math.min(t.bottom + 8, b.bottom) - Math.max(t.top - 8, b.top) > 0) { subjTag.style.display = 'none'; break; } }
  }
}
window.lensPerf = () => {
  const a = perf.frames.slice(5).sort((x, y) => x - y);
  if (!a.length) return null;
  const avg = a.reduce((s, v) => s + v, 0) / a.length;
  return { frames: a.length, avgMs: avg, p95Ms: a[Math.floor(a.length * 0.95)], maxMs: a[a.length - 1], fps: 1000 / avg };
};

// public hooks for the automated tests (not a UI)
window.lensApp = {
  state, get model() { return model; }, get rays() { return rays; }, get sys() { return sys; },
  setN, setSubject, setFocus, setExplode, setCut, setRays, setLabels, switchLens, select, preset,
  view: (name) => frameCamera(false, name), tour, camera,
  screenPointOf(id) {
    const f = freeRect(), W = window.innerWidth, H = window.innerHeight, rc = new THREE.Raycaster();
    for (let j = 0; j <= 40; j++) for (let i = 0; i <= 60; i++) {
      const x = f.left + (f.right - f.left) * i / 60, y = f.top + (f.bottom - f.top) * j / 40;
      rc.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, -(y / H) * 2 + 1), camera);
      const hits = rc.intersectObjects(model.pickables, false).filter((h) => h.object.visible);
      const hit = hits.find((h) => !state.cut || h.point.z <= 0.01);
      if (hit && hit.object.userData.partId === id) return { x, y };
    }
    return null;
  },
  freeRect,
  modelScreenBox() {
    const W = window.innerWidth, H = window.innerHeight; let l = 1e9, r = -1e9, t = 1e9, b = -1e9;
    for (const p of boundsWorld()) { const q = p.clone().project(camera); const x = (q.x * 0.5 + 0.5) * W, y = (-q.y * 0.5 + 0.5) * H; l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
    return { left: Math.round(l), right: Math.round(r), top: Math.round(t), bottom: Math.round(b) };
  },
};

// ------------------------------------------------------------------ boot
syncPanelMode();
loadLens('normal');
markStops();
setCut(true); setRays(true);
if (isCompact()) panel.classList.add('collapsed');
onResize();
frameCamera(false, 'front3q');
setSubject(2000); setFocus(2000, true);
requestAnimationFrame(frame);
window.__lensReady = true;
