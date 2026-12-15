/* Engine: floating-origin camera, opening sequence, warp travel, orbit / free flight, time control, HUD. */
(function(){
'use strict';
const { THREE, EffectComposer, UnrealBloomPass, ShaderPass, OutputPass, Pass, FullScreenQuad } = window.TH;
const DATA = window.DATA, GLSL = window.GLSL;
const V3 = THREE.Vector3, Q = THREE.Quaternion, M4 = THREE.Matrix4;
const $ = id => document.getElementById(id);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeIO = u => u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
const easeIOd = u => u < 0.5 ? 12 * u * u : 12 * Math.pow(1 - u, 2);
const Y = new V3(0, 1, 0);
function syncStatsVisibility(){
  const hidden = document.body.classList.contains('stats-off') || $('info').classList.contains('hide');
  $('info').setAttribute('aria-hidden', String(hidden));
}

/* ---------------- renderer ---------------- */
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setClearColor(0x000000, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const basePR = Math.min(window.devicePixelRatio || 1, 1.5);
let quality = 1;
const U = { sun: { value: new V3() }, time: { value: 0 }, px: { value: 1000 } };

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 1, 0.01, 1e6);
scene.add(camera);

const galaxy = window.buildGalaxy(THREE, U);
const solar = window.buildSolar(THREE, U);
scene.add(galaxy.dome); scene.add(galaxy.root); scene.add(solar.root);
solar.root.add(galaxy.localStars);
const warpLines = window.POST.makeWarp(THREE); camera.add(warpLines);

const G = galaxy.G, Rg = galaxy.Rg;

/* ---------------- post chain ---------------- */
const sceneRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
const lensMat = new THREE.ShaderMaterial({
  uniforms: { tScene: { value: sceneRT.texture }, uBH: { value: new V3() }, uN: { value: new V3(0, 1, 0) }, uTan: { value: new THREE.Vector2(1, 1) }, uTime: U.time, uOn: { value: 0 } },
  vertexShader: window.POST.fsVS, fragmentShader: window.POST.lensFS, depthTest: false, depthWrite: false
});
class ScenePass extends Pass {
  constructor(){ super(); this.needsSwap = true; this.fsq = new FullScreenQuad(lensMat); }
  render(r, writeBuffer){
    r.setRenderTarget(sceneRT); r.clear(true, true, true); r.render(scene, camera);
    r.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.fsq.render(r);
  }
  setSize(){}
  dispose(){ this.fsq.dispose(); }
}
const composer = new EffectComposer(renderer);
composer.addPass(new ScenePass());
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.65, 1.0);
composer.addPass(bloom);
const finalPass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uWarp: { value: 0 }, uTime: U.time, uRes: { value: new THREE.Vector2(1, 1) }, uFade: { value: 0 } },
  vertexShader: window.POST.fsVS, fragmentShader: window.POST.finalFS
});
composer.addPass(finalPass);
composer.addPass(new OutputPass());

let W = 1, H = 1, PR = 1;
function resize(){
  W = window.innerWidth; H = window.innerHeight; PR = basePR * quality;
  renderer.setPixelRatio(PR); renderer.setSize(W, H, false);
  composer.setPixelRatio(PR); composer.setSize(W, H);
  sceneRT.setSize(Math.floor(W * PR), Math.floor(H * PR));
  finalPass.uniforms.uRes.value.set(W * PR, H * PR);
  camera.aspect = W / H; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

/* ---------------- bodies & targets ---------------- */
const bodies = solar.bodies; const byId = solar.byId;
const sgra = Object.assign({}, DATA.sgra, { pos: G, upQ: Rg, special: true, kind: 'special', def: DATA.sgra, orbitR: 0, realR: 1 });
const milky = Object.assign({}, DATA.milky, { pos: G, upQ: Rg, special: true, kind: 'special', def: DATA.milky, orbitR: 0, realR: 1 });
const belt = solar.belt.pseudo; belt.def = DATA.belt; belt.pos.set(44 * Math.cos(0.5), 0, -44 * Math.sin(0.5)); belt.frame = 30;
byId.sgra = sgra; byId.milky = milky; byId.belt = belt;
const sun = byId.sun;
const labelled = bodies.concat([sgra]);

/* ---------------- state ---------------- */
const jd0 = (Date.now() - Date.UTC(2000, 0, 1, 12)) / 86400000;
const S = {
  mode: 'intro', camPos: new V3(), camQ: new Q(), simDays: jd0, spinDays: jd0 * 0, dir: 1, paused: false, speedDays: 0.5,
  orbit: { body: sun, yaw: 0.9, pitch: 0.2, dist: 62, yawT: 0.9, pitchT: 0.2, distT: 62, blend: 0 },
  free: { vel: new V3() }, warp: null, intro: null, warpW: 0, fovExtra: 0, streak: 0, keys: {}, orbitsOn: true, labelsOn: true,
  quality: 1, lastInteract: 0, focus: sun
};
const qInv = new Q(); const _m = new M4(); const _v = new V3(), _v2 = new V3(), _q = new Q(), _q2 = new Q();
function lookQ(eye, target, up, out){ _m.lookAt(eye, target, up); return out.setFromRotationMatrix(_m); }
function upOf(b){ return b.upQ ? _v2.copy(Y).applyQuaternion(b.upQ).clone() : Y.clone(); }

/* ---------------- opening ---------------- */
const INTRO = { T1: 11.5, T2: 11.5, d0: 34, d1: 90000, el0: 0.15, el1: 0.92, az0: 0.35, az1: 1.8, fy: 0.9, fp: 0.2, fd: 62 };
const CAPS = [
  [0.9, 6.0, 'Sagittarius A*', 'Supermassive black hole \u00b7 4 million suns \u00b7 heart of the Milky Way'],
  [8.0, 11.5, 'The Milky Way', 'Hundreds of billions of stars \u00b7 100,000 light-years across'],
  [13.0, 21.5, 'The Sun', 'Our star \u00b7 26,000 light-years from the centre']
];
function startIntro(){
  S.mode = 'intro'; S.intro = { t: 0, w: null }; S.warp = null;
  $('skip').classList.add('show'); $('info').classList.add('hide'); syncStatsVisibility(); $('hint').style.opacity = 0;
  $('list').classList.add('closed');
  $('listToggle').setAttribute('aria-expanded', 'false');
}
function setCaption(t, s){
  const c = $('caption');
  if (t){ if ($('capTitle').textContent !== t){ $('capTitle').textContent = t; $('capSub').textContent = s; } c.classList.add('show'); } else c.classList.remove('show');
}
function introUpdate(dt){
  const I = S.intro; I.t += dt;
  const T1 = INTRO.T1, T2 = INTRO.T2;
  let cap = null; for (const c of CAPS) if (I.t >= c[0] && I.t < c[1]) cap = c;
  setCaption(cap && cap[2], cap && cap[3]);
  if (I.t < T1){
    const u = I.t / T1, e = easeIO(u);
    const d = Math.exp(lerp(Math.log(INTRO.d0), Math.log(INTRO.d1), e));
    const el = lerp(INTRO.el0, INTRO.el1, easeIO(clamp(u * 1.1, 0, 1)));
    const az = lerp(INTRO.az0, INTRO.az1, e);
    _v.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).multiplyScalar(d).applyQuaternion(Rg);
    S.camPos.copy(G).add(_v);
    lookQ(S.camPos, G, galaxy.normal, S.camQ);
    S.warpW = 0;
  } else {
    if (!I.w){ I.w = { off0: S.camPos.clone() }; I.w.d0 = I.w.off0.length(); I.w.dir0 = I.w.off0.clone().normalize(); }
    const u = clamp((I.t - T1) / T2, 0, 1), e = easeIO(u);
    const dirF = new V3(Math.cos(INTRO.fp) * Math.sin(INTRO.fy), Math.sin(INTRO.fp), Math.cos(INTRO.fp) * Math.cos(INTRO.fy));
    const d = Math.exp(lerp(Math.log(I.w.d0), Math.log(INTRO.fd), e));
    _q.setFromUnitVectors(I.w.dir0, dirF); _q2.identity().slerp(_q, e);
    const dir = I.w.dir0.clone().applyQuaternion(_q2);
    S.camPos.copy(dir).multiplyScalar(d);
    const tgt = G.clone().multiplyScalar(1 - smooth(u, 0.0, 0.6));
    const up = galaxy.normal.clone().lerp(Y, smooth(u, 0.15, 0.9)).normalize();
    lookQ(S.camPos, tgt, up, S.camQ);
    S.warpW = easeIOd(u) / 3 * 0.9;
    if (u >= 1){ finishIntro(); }
  }
}
function finishIntro(){
  S.intro = null; S.warpW = 0; setCaption(null);
  const O = S.orbit; O.body = sun; O.yaw = O.yawT = INTRO.fy; O.pitch = O.pitchT = INTRO.fp; O.dist = O.distT = INTRO.fd;
  S.mode = 'orbit'; S.focus = sun; $('skip').classList.remove('show');
  if (window.matchMedia('(max-width: 900px)').matches){ $('list').classList.add('closed'); $('listToggle').setAttribute('aria-expanded', 'false'); }
  else { $('list').classList.remove('closed'); $('listToggle').setAttribute('aria-expanded', 'true'); }
  const mobileHint = window.matchMedia('(max-width: 760px)').matches;
  showHint(mobileHint ? 'Drag to orbit \u00b7 Pinch to zoom \u00b7 Bodies to choose a world' : 'Drag to orbit \u00b7 Scroll to zoom \u00b7 WASD to fly \u00b7 Click a world or pick one from the list to warp', 12000);
}

/* ---------------- warp ---------------- */
function frameDirFor(b, from){
  if (b.special && b.galactic){ // look at the black hole / galaxy from a pleasing angle in the galactic frame
    const el = b === sgra ? 0.16 : 0.9, az = 0.6;
    return new V3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).applyQuaternion(Rg);
  }
  if (b.kind === 'star'){ const d = from.clone().normalize(); d.y = Math.max(d.y, 0.14); return d.normalize(); }
  const sd = b.pos.clone().negate(); if (sd.lengthSq() < 1e-6) sd.set(1, 0, 0); sd.normalize();
  const side = Y.clone().cross(sd).normalize();
  return sd.multiplyScalar(0.55).addScaledVector(side, 0.72).addScaledVector(Y, 0.26).normalize();
}
function startWarp(b, opts){
  opts = opts || {};
  if (S.mode === 'intro'){ S.intro = null; $('skip').classList.remove('show'); setCaption(null); $('list').classList.remove('closed'); }
  const tp = b.pos.clone();
  const off0 = S.camPos.clone().sub(tp);
  let d0 = Math.max(off0.length(), b.frame * 0.2);
  const dir0 = off0.lengthSq() > 1e-12 ? off0.clone().normalize() : new V3(0, 0, 1);
  const dir1 = opts.dir || frameDirFor(b, off0);
  const d1 = opts.dist || b.frame;
  const ratio = Math.max(d0 / d1, d1 / d0);
  const dur = opts.dur || clamp(2.0 + 1.15 * Math.log10(1 + ratio), 2.4, 7.5);
  S.warp = { body: b, t: 0, dur, dir0, dir1, d0, d1, q0: S.camQ.clone(), u: 0, amp: clamp(Math.log(ratio) / 4, 0.3, 1), tp0: tp };
  S.mode = 'warp'; S.focus = b;
  if (window.matchMedia('(max-width: 900px)').matches){ $('list').classList.add('closed'); $('listToggle').setAttribute('aria-expanded', 'false'); }
  const wb = $('warpBanner'); wb.textContent = 'Warp \u00b7 ' + b.name; wb.classList.add('show');
  document.querySelectorAll('#list button').forEach(el => el.classList.toggle('on', el.dataset.id === b.id));
}
function warpUpdate(dt){
  const w = S.warp; w.t += dt; const u = clamp(w.t / w.dur, 0, 1); w.u = u;
  const e = easeIO(u); const b = w.body;
  const d = Math.exp(lerp(Math.log(w.d0), Math.log(w.d1), e));
  _q.setFromUnitVectors(w.dir0, w.dir1); _q2.identity().slerp(_q, e);
  const dir = w.dir0.clone().applyQuaternion(_q2);
  S.camPos.copy(b.pos).addScaledVector(dir, d);
  const upv = upOf(b);
  lookQ(S.camPos, b.pos, upv, _q);
  S.camQ.copy(w.q0).slerp(_q, smooth(u, 0.0, 0.38));
  S.warpW = easeIOd(u) / 3 * w.amp;
  if (u >= 1){
    // hand over to orbit mode without a visible jump
    const O = S.orbit; O.body = b; const off = S.camPos.clone().sub(b.pos);
    const loc = off.clone().applyQuaternion((b.upQ || new Q()).clone().invert());
    O.dist = O.distT = off.length(); O.pitch = O.pitchT = Math.asin(clamp(loc.y / O.dist, -1, 1)); O.yaw = O.yawT = Math.atan2(loc.x, loc.z);
    O.blend = 0; S.mode = 'orbit'; S.warp = null; S.warpW = 0; $('warpBanner').classList.remove('show');
    if (window.matchMedia('(max-width: 760px)').matches) showHint('Drag to orbit \u00b7 Pinch to zoom \u00b7 Bodies to choose a world', 12000);
  }
}

/* ---------------- orbit & free flight ---------------- */
function orbitMin(b){ return b.special ? (b === sgra ? 5 : 3000) : b.R * 1.035; }
const ORBIT_MAX = 170000;
function orbitUpdate(dt){
  const O = S.orbit, b = O.body;
  const k = 1 - Math.exp(-dt * 9);
  O.yaw += (O.yawT - O.yaw) * k; O.pitch += (O.pitchT - O.pitch) * k;
  O.distT = clamp(O.distT, orbitMin(b), ORBIT_MAX);
  O.dist = Math.exp(lerp(Math.log(O.dist), Math.log(O.distT), k));
  const galactic = b.special && b.galactic;
  O.blend = galactic ? 0 : smooth(Math.log(O.dist), Math.log(1800), Math.log(42000));
  const tgt = _v.copy(b.pos).lerp(G, O.blend).clone();
  const cp = Math.cos(O.pitch);
  const off = new V3(cp * Math.sin(O.yaw), Math.sin(O.pitch), cp * Math.cos(O.yaw)).multiplyScalar(O.dist);
  if (b.upQ) off.applyQuaternion(b.upQ);
  S.camPos.copy(tgt).add(off);
  lookQ(S.camPos, tgt, upOf(b), S.camQ);
}
const tmpA = new V3();
function freeUpdate(dt, sd){
  const f = S.free, K = S.keys;
  const fwd = _v.set(0, 0, -1).applyQuaternion(S.camQ).clone(), right = new V3(1, 0, 0).applyQuaternion(S.camQ), up = new V3(0, 1, 0).applyQuaternion(S.camQ);
  let speed = clamp(sd.d, 0.03, 1e9) * 1.3;
  if (K.ShiftLeft || K.ShiftRight) speed *= 4; if (K.ControlLeft || K.ControlRight) speed *= 0.15;
  const mv = tmpA.set(0, 0, 0);
  if (K.KeyW || K.ArrowUp) mv.addScaledVector(fwd, 1); if (K.KeyS || K.ArrowDown) mv.addScaledVector(fwd, -1);
  if (K.KeyD || K.ArrowRight) mv.addScaledVector(right, 1); if (K.KeyA || K.ArrowLeft) mv.addScaledVector(right, -1);
  if (K.KeyR) mv.addScaledVector(up, 1); if (K.KeyF) mv.addScaledVector(up, -1);
  mv.multiplyScalar(speed);
  f.vel.lerp(mv, 1 - Math.exp(-dt * 3.2));
  S.camPos.addScaledVector(f.vel, dt);
  const roll = (K.KeyE ? -1 : 0) + (K.KeyQ ? 1 : 0);
  if (roll) S.camQ.multiply(_q.setFromAxisAngle(new V3(0, 0, 1), roll * dt * 1.1)).normalize();
  for (const b of bodies){
    const d = _v.copy(S.camPos).sub(b.pos); const L = d.length(), lim = b.R * 1.02;
    if (L < lim){ S.camPos.copy(b.pos).addScaledVector(d.divideScalar(L || 1), lim); f.vel.multiplyScalar(0.2); }
  }
}
function enterFree(){
  if (S.mode !== 'orbit') return;
  S.mode = 'free'; S.free.vel.set(0, 0, 0); S.focus = null;
  showHint('Free flight \u00b7 W A S D move \u00b7 R F up / down \u00b7 Q E roll \u00b7 Shift boost \u00b7 O return to orbit', 7000);
}
function nearestBody(){ let m = 1e30, nb = sun; for (const b of bodies){ const d = S.camPos.distanceTo(b.pos) - b.R; if (d < m){ m = d; nb = b; } } return { d: m, b: nb }; }

/* ---------------- input ---------------- */
const drag = { on: false, x: 0, y: 0, sx: 0, sy: 0, moved: 0, id: null };
const touchPoints = new Map();
let pinchDistance = 0, pinched = false;
const touchGap = () => {
  const points = [...touchPoints.values()];
  return points.length < 2 ? 0 : Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
};
canvas.addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch') {
    touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    if (touchPoints.size > 1) { drag.on = false; canvas.classList.remove('drag'); pinchDistance = touchGap(); pinched = true; return; }
  }
  drag.on = true; drag.x = drag.sx = e.clientX; drag.y = drag.sy = e.clientY; drag.moved = 0; drag.id = e.pointerId;
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  canvas.classList.add('drag');
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerType === 'touch' && touchPoints.has(e.pointerId)) {
    touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPoints.size > 1) {
      const nextDistance = touchGap();
      if (pinchDistance > 0 && nextDistance > 0 && S.mode === 'orbit') S.orbit.distT = clamp(S.orbit.distT * pinchDistance / nextDistance, orbitMin(S.orbit.body), ORBIT_MAX);
      pinchDistance = nextDistance; return;
    }
    if (pinched) return;
  }
  if (!drag.on || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
  if (S.mode === 'orbit'){ S.orbit.yawT -= dx * 0.0055; S.orbit.pitchT = clamp(S.orbit.pitchT + dy * 0.0055, -1.5, 1.5); }
  else if (S.mode === 'free'){ S.camQ.multiply(_q.setFromAxisAngle(Y, -dx * 0.0032)).multiply(_q2.setFromAxisAngle(new V3(1, 0, 0), -dy * 0.0032)).normalize(); }
});
const endDrag = (e, allowPick = true) => {
  const wasPinched = pinched;
  if (e.pointerType === 'touch') {
    touchPoints.delete(e.pointerId);
    if (!touchPoints.size) { pinchDistance = 0; pinched = false; }
    else if (touchPoints.size < 2) pinchDistance = 0;
  }
  if (!drag.on || drag.id !== e.pointerId) return;
  drag.on = false; canvas.classList.remove('drag');
  if (allowPick && !wasPinched && drag.moved < 5) pick(e.clientX, e.clientY);
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', e => endDrag(e, false));
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  if (S.mode === 'orbit'){ S.orbit.distT = clamp(S.orbit.distT * Math.exp(e.deltaY * 0.0013), orbitMin(S.orbit.body), ORBIT_MAX); }
  else if (S.mode === 'free'){ const fwd = new V3(0, 0, -1).applyQuaternion(S.camQ); S.free.vel.addScaledVector(fwd, -e.deltaY * 0.012 * clamp(nearestBody().d, 0.05, 1e8)); }
}, { passive: false });
const MOVE = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'KeyF', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
window.addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT' && e.code === 'Space'){ e.preventDefault(); }
  S.keys[e.code] = true;
  if (MOVE.includes(e.code) && S.mode === 'orbit') enterFree();
  if (e.repeat) return;
  switch (e.code){
    case 'Space': e.preventDefault(); togglePause(); break;
    case 'Escape': if (S.mode === 'intro') skipIntro(); break;
    case 'KeyO': if (S.mode === 'free' || S.mode === 'orbit') startWarp(nearestBody().b); break;
    case 'KeyL': toggleLabels(); break;
    case 'KeyT': toggleOrbits(); break;
    case 'KeyH': document.body.classList.toggle('nohud'); break;
    case 'KeyG': if (S.mode !== 'intro') startWarp(milky); break;
    case 'KeyB': if (S.mode !== 'intro') startWarp(sgra); break;
    case 'BracketLeft': setSpeedSlider(+$('speed').value - 40); break;
    case 'BracketRight': setSpeedSlider(+$('speed').value + 40); break;
    default:
      if (/^Digit[0-8]$/.test(e.code) && S.mode !== 'intro'){ const ids = ['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']; startWarp(byId[ids[+e.code.slice(5)]]); }
  }
});
window.addEventListener('keyup', e => { S.keys[e.code] = false; });
window.addEventListener('blur', () => { S.keys = {}; });

function pick(cx, cy){
  if (S.mode === 'intro' || S.mode === 'warp') return;
  const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2); const pxk = H / 2 / tanH;
  qInv.copy(S.camQ).invert();
  let best = null, bz = 1e30;
  for (const b of labelled){
    const v = _v.copy(b.pos).sub(S.camPos).applyQuaternion(qInv); if (v.z >= -1e-6) continue;
    if (b.kind === 'moon' && S.camPos.distanceTo(b.parent.pos) > b.def.a * 40) continue;
    if (b.kind === 'planet' && S.camPos.length() > 1500) continue;
    const sx = W / 2 + v.x / -v.z * pxk, sy = H / 2 - v.y / -v.z * pxk;
    const r = Math.max(b.R / -v.z * pxk, 15);
    if (Math.hypot(cx - sx, cy - sy) < r && -v.z < bz){ bz = -v.z; best = b; }
  }
  if (best && !(S.mode === 'orbit' && S.orbit.body === best && S.orbit.dist < best.frame * 1.3)) startWarp(best);
}

/* ---------------- time control ---------------- */
function speedFromSlider(v){ return Math.pow(10, -2 + 4.7 * v / 1000); }
function setSpeedSlider(v){ v = clamp(v, 0, 1000); $('speed').value = v; S.speedDays = speedFromSlider(v); updateTimeUI(); }
function fmtSpeed(v){ if (v < 1) return (v * 24).toFixed(1) + ' hr / s'; if (v < 60) return v.toFixed(v < 10 ? 1 : 0) + ' days / s'; if (v < 730) return (v / 30.44).toFixed(1) + ' months / s'; return (v / 365.25).toFixed(1) + ' years / s'; }
function updateTimeUI(){
  $('speedLabel').textContent = S.paused ? 'Paused' : (S.dir < 0 ? '\u2212 ' : '') + fmtSpeed(S.speedDays);
  $('btnPause').innerHTML = S.paused ? '&#9654;' : '&#10074;&#10074;'; $('btnPause').classList.toggle('on', S.paused);
  $('btnRev').classList.toggle('on', S.dir < 0);
}
function togglePause(){ S.paused = !S.paused; updateTimeUI(); }
$('btnPause').onclick = togglePause;
$('btnRev').onclick = () => { S.dir *= -1; updateTimeUI(); };
$('speed').oninput = e => setSpeedSlider(+e.target.value);
function toggleOrbits(){ S.orbitsOn = !S.orbitsOn; solar.orbitGroup.visible = S.orbitsOn; $('btnOrbits').classList.toggle('on', S.orbitsOn); }
function toggleLabels(){ S.labelsOn = !S.labelsOn; $('labels').style.display = S.labelsOn ? '' : 'none'; $('btnLabels').classList.toggle('on', S.labelsOn); }
$('btnOrbits').onclick = toggleOrbits; $('btnLabels').onclick = toggleLabels;
$('btnStats').onclick = () => {
  const visible = $('btnStats').getAttribute('aria-pressed') !== 'true';
  $('btnStats').setAttribute('aria-pressed', String(visible));
  $('btnStats').classList.toggle('on', visible);
  document.body.classList.toggle('stats-off', !visible);
  syncStatsVisibility();
};
$('btnReplay').onclick = () => startIntro();
function skipIntro(){ if (S.mode !== 'intro') return; const dirF = new V3(Math.cos(INTRO.fp) * Math.sin(INTRO.fy), Math.sin(INTRO.fp), Math.cos(INTRO.fp) * Math.cos(INTRO.fy)); startWarp(sun, { dir: dirF, dist: INTRO.fd, dur: 3.2 }); }
$('skip').onclick = skipIntro;
setSpeedSlider(361);
$('listToggle').onclick = () => {
  const closed = $('list').classList.toggle('closed');
  $('listToggle').setAttribute('aria-expanded', String(!closed));
  if (!closed && window.matchMedia('(max-width: 900px)').matches){ $('info').classList.add('hide'); syncStatsVisibility(); }
};

let hintTimer = 0;
function showHint(t, ms){ const h = $('hint'); h.textContent = t; h.style.opacity = 1; clearTimeout(hintTimer); hintTimer = setTimeout(() => { h.style.opacity = 0; }, ms || 6000); }

/* ---------------- body list & labels ---------------- */
const listEl = $('list');
function addHead(t){ const h = document.createElement('h4'); h.textContent = t; listEl.appendChild(h); }
function addBtn(b, cls){
  const el = document.createElement('button'); el.dataset.id = b.id; if (cls) el.className = cls;
  el.innerHTML = '<i style="color:' + b.color + ';background:' + b.color + '"></i>' + b.name;
  el.onclick = () => { if (S.mode !== 'intro') startWarp(b); else { startWarp(b); } };
  listEl.appendChild(el);
}
addHead('Galaxy'); addBtn(sgra); addBtn(milky);
addHead('Star'); addBtn(sun);
addHead('Planets'); bodies.filter(b => b.kind === 'planet').forEach(b => {
  addBtn(b);
  bodies.filter(m => m.kind === 'moon' && m.parent === b).forEach(m => addBtn(m, 'moon'));
});
addHead('Region'); addBtn(belt);

const labelsEl = $('labels'); const labelEls = new Map();
labelled.forEach(b => {
  const el = document.createElement('div'); el.className = 'lbl' + (b.kind === 'moon' ? ' moon' : ''); el.textContent = b.name;
  el.onclick = ev => { ev.stopPropagation(); if (S.mode !== 'intro') startWarp(b); };
  labelsEl.appendChild(el); labelEls.set(b, el);
});
function updateLabels(sunDist){
  if (!S.labelsOn) return;
  const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2); const pxk = H / 2 / tanH;
  const hideAll = S.mode === 'intro' || (S.mode === 'warp' && S.warpW > 0.5);
  for (const b of labelled){
    const el = labelEls.get(b);
    let show = !hideAll;
    const v = _v.copy(b.pos).sub(S.camPos).applyQuaternion(qInv); const z = -v.z;
    let sx = 0, sy = 0, rpx = 0;
    if (z <= 1e-6) show = false;
    else { sx = W / 2 + v.x / z * pxk; sy = H / 2 - v.y / z * pxk; rpx = b.R / z * pxk; }
    if (show){
      if (b.kind === 'moon') show = S.camPos.distanceTo(b.parent.pos) < b.def.a * 9 && rpx < 150;
      else if (b.kind === 'planet') show = sunDist < 1500 && rpx < 260;
      else if (b === sun){ show = sunDist < 120000 && rpx < 300; const t = sunDist > 2500 ? 'Solar System' : 'Sun'; if (el.textContent !== t) el.textContent = t; }
      else if (b === sgra) show = S.camPos.distanceTo(G) > 60 && rpx < 100 && S.camPos.distanceTo(G) < 150000;
    }
    if (!show || sx < -80 || sx > W + 80 || sy < -30 || sy > H + 30){ el.style.opacity = 0; el.style.visibility = 'hidden'; continue; }
    el.style.visibility = 'visible'; el.style.opacity = rpx > 120 ? clamp(1 - (rpx - 120) / 120, 0, 1) : 1;
    el.style.transform = 'translate(' + (sx + Math.min(rpx, 220) * 0.72 + 4).toFixed(1) + 'px,' + (sy - 9).toFixed(1) + 'px)';
    el.classList.toggle('sel', S.focus === b);
  }
}

/* ---------------- info panel ---------------- */
let shownId = null, infoAcc = 1;
function fmtKm(km){
  if (km < 10) return km.toFixed(1) + ' km'; if (km < 10000) return Math.round(km).toLocaleString('en-US') + ' km';
  if (km < 1.5e7) return (km / 1e6 < 1 ? Math.round(km).toLocaleString('en-US') + ' km' : (km / 1e6).toFixed(2) + ' million km');
  const au = km / 1.496e8; return au < 100 ? au.toFixed(2) + ' AU' : Math.round(au).toLocaleString('en-US') + ' AU';
}
function fmtLy(ly){ return ly < 1 ? (ly * 63241).toFixed(0) + ' AU' : ly < 100 ? ly.toFixed(1) + ' light-years' : Math.round(ly).toLocaleString('en-US') + ' light-years'; }
function subject(sunDist){
  if (S.mode === 'intro') return null;
  if (S.mode === 'warp') return S.warp.u > 0.4 ? S.warp.body : null;
  const dG = S.camPos.distanceTo(G);
  if (S.mode === 'orbit'){ const O = S.orbit; if (O.blend > 0.6) return milky; return O.body; }
  if (dG < 900) return sgra;
  if (sunDist > 7000) return milky;
  const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  let best = null, bs = 0;
  for (const b of bodies.concat([belt])){
    const v = _v.copy(b.pos).sub(S.camPos).applyQuaternion(qInv); const L = v.length(); if (v.z >= 0) continue;
    const ang = Math.acos(clamp(-v.z / L, -1, 1)); const aR = Math.asin(Math.min(1, b.R / L));
    if (b === belt) continue;
    if (ang < Math.max(aR * 1.3, 0.08) && aR > 0.004 && aR > bs){ bs = aR; best = b; }
  }
  return best;
}
function updateInfo(sunDist){
  const s = S.mode === 'intro' ? null : subject(sunDist); const info = $('info');
  if (window.matchMedia('(max-width: 900px)').matches && !$('list').classList.contains('closed')) { info.classList.add('hide'); syncStatsVisibility(); return; }
  if (!s){ info.classList.add('hide'); shownId = null; syncStatsVisibility(); return; }
  if (shownId !== s.id){
    shownId = s.id; const d = s.def || s;
    $('infoType').textContent = d.type || ''; $('infoName').textContent = s.name; $('infoDesc').textContent = d.desc || '';
    const dl = $('infoFacts'); dl.innerHTML = '';
    (d.facts || []).slice(0, 6).forEach(f => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = f[0]; dd.textContent = f[1]; dl.appendChild(dt); dl.appendChild(dd); });
  }
  info.classList.remove('hide'); syncStatsVisibility();
  let label = 'Altitude', val = '';
  if (s === milky){ label = 'From the Sun'; val = fmtLy(sunDist * DATA.LY_PER_UNIT); }
  else if (s === sgra){ label = 'From horizon'; val = fmtKm(Math.max(0, S.camPos.distanceTo(G) - 1) * 12.7e6); }
  else if (s === belt){ label = 'From the Sun'; val = fmtKm(sunDist * 1.496e8 / 30 * 1.0); }
  else { const dist = S.camPos.distanceTo(s.pos); const alt = Math.max(0, (dist - s.R) / s.R * s.realR); val = fmtKm(alt); if (sunDist > 3000){ label = 'From the Sun'; val = fmtLy(sunDist * DATA.LY_PER_UNIT); } }
  $('infoDistLabel').textContent = label; $('infoDist').textContent = val;
}
function updateReadout(sunDist, sd){
  const mode = { intro: 'Opening', warp: 'Warp', orbit: 'Orbit', free: 'Free flight' }[S.mode];
  let scale;
  if (sunDist > 2500) scale = 'Sun ' + fmtLy(sunDist * DATA.LY_PER_UNIT); else scale = 'Sun ' + (sunDist / 23).toFixed(2) + ' AU';
  $('readout').innerHTML = mode + '<br><b>' + scale + '</b>';
}
function updateDate(){
  const dt = new Date(Date.UTC(2000, 0, 1, 12) + S.simDays * 86400000);
  const y = dt.getUTCFullYear(); $('dateLabel').textContent = isFinite(y) ? (dt.toISOString().slice(0, 10)) : '---';
}

/* ---------------- main loop ---------------- */
let last = performance.now(), frames = 0, acc = 0, slowN = 0, fastN = 0, first = true;
const solarUp = new V3();
function frame(now){
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000); last = now; if (dt <= 0) dt = 1 / 60;
  U.time.value += dt;

  // time
  if (!S.paused){
    const v = S.speedDays * S.dir; S.simDays += v * dt;
    const av = Math.abs(S.speedDays); const sp = av <= 3 ? av : 3 * (1 + 0.12 * Math.log2(av / 3));
    S.spinDays += Math.sign(v) * sp * dt;
  }
  solar.update(S.simDays, S.spinDays, S.camPos);

  // camera
  let sd = nearestBody();
  if (S.mode === 'intro') introUpdate(dt);
  else if (S.mode === 'warp') warpUpdate(dt);
  else if (S.mode === 'orbit') orbitUpdate(dt);
  else freeUpdate(dt, sd);
  sd = nearestBody();
  const sunDist = S.camPos.length();
  const dG = S.camPos.distanceTo(G);

  // streak flow & fov
  const w = S.warpW; S.streak += dt * (0.05 + w * 1.4);
  const fov = 55 + 24 * w; if (Math.abs(camera.fov - fov) > 0.01 || first){ camera.fov = fov; }
  let near = clamp(sd.d * 0.12, 0.0008, 150);
  if (dG < 3000) near = Math.min(near, Math.max(0.02, dG * 0.015));
  camera.near = near; camera.far = 1e6; camera.updateProjectionMatrix();
  camera.position.set(0, 0, 0); camera.quaternion.copy(S.camQ); camera.updateMatrixWorld(true);
  qInv.copy(S.camQ).invert();
  const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  U.px.value = H * PR / (2 * tanH);

  // floating origin: the camera sits at (0,0,0); the worlds move
  solar.root.position.copy(S.camPos).negate();
  galaxy.root.position.copy(G).sub(S.camPos);
  U.sun.value.copy(S.camPos).negate().applyQuaternion(qInv);
  solar.updateView(S.camQ);
  galaxy.update(sunDist);
  warpLines.material.uniforms.uW.value = w; warpLines.material.uniforms.uOff.value = S.streak; warpLines.material.uniforms.uK.value = Math.max(1, near * 3);

  // black hole lens
  const lu = lensMat.uniforms;
  lu.uBH.value.copy(G).sub(S.camPos).applyQuaternion(qInv);
  lu.uN.value.copy(galaxy.normal).applyQuaternion(qInv);
  lu.uTan.value.set(tanH * camera.aspect, tanH);
  lu.uOn.value = dG < 4000 ? 1 : 0;
  finalPass.uniforms.uWarp.value = w;
  finalPass.uniforms.uFade.value = first ? 0 : Math.min(1, finalPass.uniforms.uFade.value + dt * 0.9);

  composer.render(dt);

  // UI
  updateLabels(sunDist);
  infoAcc += dt; if (infoAcc > 0.2){ infoAcc = 0; updateInfo(sunDist); updateReadout(sunDist, sd); updateDate(); }
  if (S.mode !== 'warp') $('warpBanner').classList.remove('show');

  // adaptive quality
  acc += dt; frames++;
  if (frames >= 30){
    const avg = acc / frames; acc = 0; frames = 0;
    if (avg > 0.026){ slowN++; fastN = 0; } else if (avg < 0.0155){ fastN++; slowN = 0; } else { slowN = 0; fastN = 0; }
    if (slowN >= 2 && quality > 0.55){ quality = Math.max(0.55, quality - 0.15); slowN = 0; resize(); }
    if (fastN >= 8 && quality < 1){ quality = Math.min(1, quality + 0.15); fastN = 0; resize(); }
  }
  if (first){ first = false; setTimeout(() => $('boot').classList.add('gone'), 250); }
}

window.__cosmos = { S, startWarp, byId, camera, renderer, startIntro, skipIntro, galaxy, solar, setSpeedSlider, bloom, lensMat };
startIntro();
requestAnimationFrame(frame);
})();
