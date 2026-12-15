import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a1013);
scene.fog = new THREE.Fog(0x0a1013, 14, 40);
const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 80);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

// light
scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x15202a, 0.85));
const sun = new THREE.DirectionalLight(0xffffff, 1.7);
sun.position.set(3, -4, 8);
scene.add(sun);

// floor: dark slab with a metre grid so the 3.46 m and 1.73 m distances can be read off the picture
const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x0f1a20, roughness: 0.95 }));
scene.add(floor);
const grid = new THREE.GridHelper(60, 60, 0x2a4350, 0x172830);
grid.rotation.x = Math.PI / 2;
grid.position.z = 0.001;
scene.add(grid);
const axes = new THREE.AxesHelper(0.5);
axes.position.z = 0.002;
scene.add(axes);

// ---------------------------------------------------------------------------------------- model
const bodies = {};       // name -> Group (pose set every frame)
let model = null;
const COLORS = { body: 0x8fa6b3, foot: 0xffb347, head: 0xcfd9de };
function buildModel(m) {
  model = m;
  for (const g of m.geoms) {
    if (g.type === 'plane') continue;
    const grp = bodies[g.body] ?? (bodies[g.body] = new THREE.Group());
    let geo;
    if (g.type === 'capsule') { geo = new THREE.CapsuleGeometry(g.size[0], g.size[1] * 2, 6, 16); geo.rotateX(Math.PI / 2); }
    else if (g.type === 'box') geo = new THREE.BoxGeometry(g.size[0] * 2, g.size[1] * 2, g.size[2] * 2);
    else if (g.type === 'sphere') geo = new THREE.SphereGeometry(g.size[0], 24, 16);
    else continue;
    const col = g.name.startsWith('foot') ? COLORS.foot : g.name === 'head' ? COLORS.head : COLORS.body;
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: col, roughness: 0.55, metalness: 0.15 }));
    mesh.position.set(...g.pos);
    mesh.quaternion.set(g.quat[1], g.quat[2], g.quat[3], g.quat[0]);   // mujoco w,x,y,z -> three x,y,z,w
    grp.add(mesh);
    if (g.name.startsWith('foot')) {
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x1a1205 }));
      edges.position.copy(mesh.position); edges.quaternion.copy(mesh.quaternion);
      grp.add(edges);
    }
  }
  for (const grp of Object.values(bodies)) { grp.matrixAutoUpdate = true; scene.add(grp); }
}

// ---------------------------------------------------------------------------------------- data
const cache = {};
const state = { run: 'nominal', data: null, frames: null, t: 0, playing: true, speed: 1, cam: 'follow', verification: null };
let trailL, trailR, trailP;

function parseCsv(text) {
  const lines = text.trim().split('\n');
  const head = lines[0].split(',');
  const idx = Object.fromEntries(head.map((h, i) => [h, i]));
  const want = ['t', 'phase', 'actuation_on', 'base_x', 'base_y', 'base_z', 'yaw_deg', 'pitch_deg', 'roll_deg', 'N_left', 'N_right', 'nonfoot_floor_contact', 'max_xfrc_applied', 'mocap_bodies', 'resets', 'sum_abs_effort', 'max_abs_effort', 'footL_x', 'footL_y', 'footR_x', 'footR_y'];
  const out = {};
  for (const k of want) out[k] = k === 'phase' ? new Array(lines.length - 1) : new Float32Array(lines.length - 1);
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    for (const k of want) out[k][i - 1] = k === 'phase' ? c[idx[k]] : +c[idx[k]];
  }
  out.n = lines.length - 1;
  return out;
}

async function loadRun(name) {
  if (cache[name]) return cache[name];
  const [csv, fr] = await Promise.all([fetch(`./evidence/${name}.csv`).then((r) => r.text()), fetch(`./evidence/${name}.frames.json`).then((r) => r.json())]);
  cache[name] = { d: parseCsv(csv), fr };
  return cache[name];
}

function makeTrails(d) {
  for (const t of [trailL, trailR, trailP]) if (t) scene.remove(t);
  const mk = (xs, ys, color, z) => {
    const pts = [];
    for (let i = 0; i < d.n; i += 2) pts.push(new THREE.Vector3(xs[i], ys[i], z));
    return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 }));
  };
  // sole-centre traces show where each foot actually stood
  trailL = mk(d.footL_x, d.footL_y, 0x46d3c0, 0.004);
  trailR = mk(d.footR_x, d.footR_y, 0xffb347, 0.004);
  trailP = mk(d.base_x, d.base_y, 0x6aa8ff, 0.006);
  scene.add(trailL, trailR, trailP);
}

async function select(name) {
  state.run = name;
  const r = await loadRun(name);
  state.data = r.d; state.frames = r.fr; state.t = 0;
  makeTrails(r.d);
  const tEnd = r.d.t[r.d.n - 1];
  $('scrub').max = String(Math.round(tEnd * 100));
  $('about').textContent = name === 'nominal_cut'
    ? 'Actuation is switched off once, in the middle of the sixth step (a swing foot is in the air). Every actuator force reads exactly zero from then on, and the body collapses: the walk was driven by the controller, not by the body falling forward.'
    : 'The 3D body is drawn from poses recorded at 50 Hz while MuJoCo stepped at 500 Hz. Nothing here is animated by hand: the walk, the 90 degree turn and the stop all come from physics and the controller\'s torque commands. Blue line: pelvis path. Teal and amber lines: where each foot stood.';
  updateVerification();
  poseAt(0);
}

async function updateVerification() {
  try {
    if (!state.verification) state.verification = await fetch('./evidence/verification.json').then((r) => r.json());
    const v = state.verification;
    const mine = v.checks.filter((c) => c.name.startsWith(state.run === 'nominal_cut' ? 'cut:' : state.run + ':'));
    const ok = mine.filter((c) => c.pass).length;
    $('vVer').textContent = `${ok}/${mine.length} checks pass`;
    $('vVer').className = ok === mine.length ? '' : 'bad';
  } catch { $('vVer').textContent = 'not available'; }
}

// ---------------------------------------------------------------------------------------- pose + hud
const tmpV = new THREE.Vector3();
function poseAt(t) {
  const { frames, data: d } = state;
  if (!frames) return;
  const fi = Math.min(frames.frames.length - 1, Math.max(0, Math.round(t * frames.fps)));
  const f = frames.frames[fi];
  frames.bodies.forEach((name, k) => {
    const g = bodies[name];
    if (!g) return;
    const o = 1 + k * 7;
    g.position.set(f[o], f[o + 1], f[o + 2]);
    g.quaternion.set(f[o + 4], f[o + 5], f[o + 6], f[o + 3]);
  });
  const i = Math.min(d.n - 1, Math.max(0, Math.round(t * 100)));
  $('phase').textContent = d.phase[i];
  const on = d.actuation_on[i] > 0.5;
  const a = $('act');
  a.textContent = on ? 'actuation ON' : 'actuation OFF (all actuator force = 0)';
  a.className = 'chip ' + (on ? 'on' : 'off');
  $('vpos').textContent = `${d.base_x[i].toFixed(2)}, ${d.base_y[i].toFixed(2)}, ${d.base_z[i].toFixed(2)}`;
  $('vang').textContent = `${d.yaw_deg[i].toFixed(1)} / ${d.pitch_deg[i].toFixed(1)} / ${d.roll_deg[i].toFixed(1)}`;
  $('vN').textContent = `${d.N_left[i].toFixed(0)} / ${d.N_right[i].toFixed(0)}`;
  $('vE').textContent = `${d.sum_abs_effort[i].toFixed(0)} / ${d.max_abs_effort[i].toFixed(0)}`;
  $('vNF').textContent = d.nonfoot_floor_contact[i] ? 'yes (body on floor)' : 'none';
  $('vNF').className = d.nonfoot_floor_contact[i] ? 'bad' : '';
  $('vRes').textContent = `${d.resets[i]} / ${d.mocap_bodies[i]} / ${d.max_xfrc_applied[i].toFixed(0)} N`;
  $('tlabel').textContent = `${t.toFixed(2)} / ${d.t[d.n - 1].toFixed(2)} s`;
  $('scrub').value = String(Math.round(t * 100));
  drawPlots(t);
  placeCamera(f[1], f[2], f[3]);
}

// ---------------------------------------------------------------------------------------- camera
let lastCam = null;
function placeCamera(px, py, pz) {
  if (state.cam === 'top') {
    controls.enabled = false;
    camera.up.set(0, 1, 0);
    camera.position.set(2.3, 0.9, 11);
    controls.target.set(2.3, 0.9, 0);
    camera.lookAt(controls.target);
    return;
  }
  controls.enabled = true;
  camera.up.set(0, 0, 1);
  if (state.cam === 'follow') {
    const delta = tmpV.set(px, py, 0.9).sub(controls.target);
    controls.target.add(delta);
    camera.position.add(delta);
  }
  controls.update();
}
function setCam(mode) {
  state.cam = mode;
  document.querySelectorAll('#cam button').forEach((b) => b.classList.toggle('on', b.dataset.cam === mode));
  if (mode === 'follow') { controls.target.set(0, 0, 0.9); camera.position.set(2.6, -2.8, 1.5); }
  if (mode === 'orbit') { controls.target.set(2.2, 0.9, 0.7); camera.position.set(7.5, -5.0, 4.6); }
  camera.up.set(0, 0, 1);
  poseAt(state.t);
}

// ---------------------------------------------------------------------------------------- plots
function plot(id, series, yr, t, opts = {}) {
  const c = $(id);
  const dpr = Math.min(devicePixelRatio, 2);
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const d = state.data;
  const T = d.t[d.n - 1];
  const X = (tt) => 30 + (tt / T) * (w - 36);
  const Y = (v) => h - 14 - ((v - yr[0]) / (yr[1] - yr[0])) * (h - 22);
  g.font = '10px ui-monospace,Consolas,monospace';
  g.fillStyle = '#7f98a2'; g.strokeStyle = '#1d2d35'; g.lineWidth = 1;
  for (const v of opts.ticks ?? [yr[0], (yr[0] + yr[1]) / 2, yr[1]]) {
    g.beginPath(); g.moveTo(30, Y(v)); g.lineTo(w - 6, Y(v)); g.stroke();
    g.fillText(String(Math.round(v * 100) / 100), 0, Y(v) + 3);
  }
  // phase bands
  let last = d.phase[0], s0 = 0;
  const bands = [];
  for (let i = 1; i <= d.n; i++) if (i === d.n || d.phase[i] !== last) { bands.push([last, s0, i - 1]); last = d.phase[i]; s0 = i; }
  for (const [name, a, b] of bands) {
    g.fillStyle = name === 'turn' ? 'rgba(255,179,71,.09)' : name === 'init' || name === 'stop' ? 'rgba(255,255,255,.03)' : 'rgba(70,211,192,.05)';
    g.fillRect(X(d.t[a]), 4, X(d.t[b]) - X(d.t[a]), h - 18);
  }
  // cut marker
  const off = d.actuation_on.indexOf(0);
  if (off >= 0) { g.fillStyle = 'rgba(255,107,122,.18)'; g.fillRect(X(d.t[off]), 4, w - 6 - X(d.t[off]), h - 18); }
  for (const s of series) {
    g.strokeStyle = s.color; g.lineWidth = 1.5; g.beginPath();
    for (let i = 0; i < d.n; i += 2) { const x = X(d.t[i]), y = Y(s.v[i] * (s.k ?? 1)); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
  }
  g.strokeStyle = '#ffffff'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(t), 4); g.lineTo(X(t), h - 14); g.stroke();
  g.fillStyle = '#7f98a2'; g.fillText('0', 28, h - 3); g.fillText(T.toFixed(1) + ' s', w - 34, h - 3);
}
function drawPlots(t) {
  const d = state.data;
  plot('pForce', [{ v: d.N_left, color: '#46d3c0' }, { v: d.N_right, color: '#ffb347' }], [0, 1000], t, { ticks: [0, 500, 1000] });
  plot('pBase', [{ v: d.base_z, color: '#6aa8ff', k: 100 }, { v: d.yaw_deg, color: '#ff6b7a' }], [-20, 120], t, { ticks: [0, 45, 90] });
  plot('pEffort', [{ v: d.sum_abs_effort, color: '#d9e6ea' }], [0, 600], t, { ticks: [0, 300, 600] });
}

// ---------------------------------------------------------------------------------------- loop
function resize() {
  const r = $('stage').getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(r.height, 1);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe($('stage'));

let prev = performance.now();
function tick(now) {
  const dt = Math.min(0.1, (now - prev) / 1000);
  prev = now;
  if (state.data) {
    if (state.playing) {
      state.t += dt * state.speed;
      const T = state.data.t[state.data.n - 1];
      if (state.t >= T) { state.t = T; state.playing = false; $('play').textContent = 'Replay'; }
    }
    poseAt(state.t);
  }
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

$('play').onclick = () => {
  if (!state.playing && state.t >= state.data.t[state.data.n - 1] - 0.01) state.t = 0;
  state.playing = !state.playing;
  $('play').textContent = state.playing ? 'Pause' : 'Play';
};
$('scrub').oninput = (e) => { state.t = +e.target.value / 100; state.playing = false; $('play').textContent = 'Play'; };
$('speed').onchange = (e) => { state.speed = +e.target.value; };
$('run').onchange = (e) => { state.playing = true; $('play').textContent = 'Pause'; select(e.target.value); };
document.querySelectorAll('#cam button').forEach((b) => (b.onclick = () => setCam(b.dataset.cam)));
window.__viewer = { state, setCam, select };

buildModel(await fetch('./evidence/model_geoms.json').then((r) => r.json()));
setCam('follow');
resize();
const q = new URLSearchParams(location.search);
if (q.get('run')) $('run').value = q.get('run');
await select($('run').value);
if (q.get('t')) { state.t = +q.get('t'); state.playing = false; $('play').textContent = 'Play'; }
if (q.get('cam')) setCam(q.get('cam'));
requestAnimationFrame(tick);
