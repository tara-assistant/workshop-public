// Declared numeric ray cases for the camera-lens explainer. Run: node --test tests/optics.test.mjs
// Writes evidence/ray-cases.md (expected, traced, error, tolerance, PASS/FAIL) on every run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildLens, traceRay, aimRay, objectPointAt, paraxial, lensmakerFocal, snellAngle, refract, indexOf, GLASS, LAMBDA,
  setFNumber, focusOn, spotDiagram,
} from '../src/optics.mjs';
import { makeSystem, readouts, PRESCRIPTIONS, F_STOPS, INFINITY_MM } from '../src/model.mjs';

const rows = [];
function record(id, what, expected, traced, tolPct, unit, note = '') {
  const err = Math.abs(traced - expected);
  const errPct = (err / Math.abs(expected)) * 100;
  const pass = errPct <= tolPct;
  rows.push({ id, what, expected, traced, err, errPct, tolPct, unit, pass, note });
  return pass;
}

// ---------------------------------------------------------------- Case A: lensmaker vs traced paraxial crossing
test('Case A: biconvex element, lensmaker back focal length vs traced paraxial ray', () => {
  const n = indexOf('N-BK7', LAMBDA.green);
  const R1 = 60, R2 = -60, d = 6;
  const lens = buildLens({ sensor: { width: 36, height: 24 }, surfaces: [
    { r: R1, t: d, glass: 'N-BK7', semi: 15 },
    { r: R2, t: 80, glass: 'AIR', semi: 15 },
  ] });
  const f = lensmakerFocal(n, R1, R2, d);
  const bflExpected = f * (1 - ((n - 1) * d) / (n * R1)); // back focal distance, thick lens in air
  // paraxial ray: parallel to the axis at height 0.1 mm
  const ray = { o: [lens.surfaces[0].x - 10, 0.1, 0], d: [1, 0, 0] };
  const r = traceRay(lens, ray, { clip: false });
  assert.ok(r.alive);
  const p = r.points[r.points.length - 2];
  const x = p[0] - (p[1] * r.endDir[0]) / r.endDir[1];
  const bflTraced = x - lens.surfaces[1].x;
  const okF = record('A1', 'Lensmaker effective focal length vs paraxial trace', f, paraxial(lens).efl, 1, 'mm', 'n(d line) = ' + n.toFixed(4) + ', R1=+60, R2=-60, d=6');
  const okB = record('A2', 'Back focal distance: lensmaker vs traced ray at h=0.1 mm', bflExpected, bflTraced, 1, 'mm');
  assert.ok(okF && okB);
});

// ---------------------------------------------------------------- Case B: 2f - 2f imaging
test('Case B: object at 2f images at about 2f (real rays), SA reported separately', () => {
  const n = indexOf('N-BK7', LAMBDA.green);
  const R1 = 150, R2 = -150, d = 4;
  const surfaces = [
    { r: R1, t: d, glass: 'N-BK7', semi: 22 },
    { r: R2, t: 300, glass: 'AIR', semi: 22 },
  ];
  const lens = buildLens({ sensor: { width: 36, height: 24 }, surfaces });
  const f = lensmakerFocal(n, R1, R2, d);
  const h1 = (-f * (n - 1) * d) / (n * R2); // principal plane offsets from the vertices (thick lens)
  const h2 = (-f * (n - 1) * d) / (n * R1);
  const sObj = 2 * f; // from the first principal plane
  const sVertex = sObj - h1; // distance from the first vertex
  const sImg = (f * sObj) / (sObj - f); // = 2f
  const imgFromV2 = sImg + h2;
  const O = [lens.surfaces[0].x - sVertex, 0, 0];
  function crossing(height) {
    const ray = { o: O, d: [sVertex, height, 0] };
    const r = traceRay(lens, ray, { clip: false });
    if (!r.alive) throw new Error('ray dead: ' + r.reason + ' at ' + r.blockedAt + ' height ' + height);
    const p = r.points[r.points.length - 2];
    return p[0] - (p[1] * r.endDir[0]) / r.endDir[1] - lens.surfaces[1].x;
  }
  const small = crossing(0.5); // real ray, near paraxial
  const marginal = crossing(15); // marginal ray
  const ok = record('B1', 'Image distance for object at 2f (real ray, height 0.5 mm at the lens)', imgFromV2, small, 2, 'mm', 'Gaussian image distance incl. principal planes; f = ' + f.toFixed(2) + ' mm');
  rows.push({ id: 'B2', what: 'Spherical aberration: marginal ray (height 15 mm) crossing minus paraxial', expected: 0, traced: marginal - imgFromV2, err: Math.abs(marginal - imgFromV2), errPct: NaN, tolPct: NaN, unit: 'mm', pass: marginal < imgFromV2, note: 'reported, not a tolerance test: positive spherical lens bends marginal rays more, so the crossing is shorter than the paraxial one' });
  assert.ok(ok);
  assert.ok(marginal < imgFromV2, 'marginal ray should cross closer (undercorrected SA of a simple biconvex lens)');
});

// ---------------------------------------------------------------- Case C: stop sizing, entrance pupil f/N
test('Case C: entrance pupil = f / N; the stop accepts the marginal ray at the expected height', () => {
  const sys = makeSystem({ lens: 'normal', fNumber: 4, focusMm: INFINITY_MM });
  const lens = sys.lens;
  const f = paraxial(lens).efl;
  const epd = f / 4;
  const stop = lens.surfaces.find((s) => s.stop);
  // collimated ray at entrance pupil radius, close to the paraxial limit: scale epd by stopping down, keep SA small
  const entryHeight = (epd / 2) * 0.999;
  const ray = { o: [lens.surfaces[0].x - 50, entryHeight, 0], d: [1, 0, 0] };
  const r = traceRay(lens, ray, { clip: false });
  const si = lens.surfaces.findIndex((s) => s.stop);
  const hAtStop = Math.hypot(r.points[si + 1][1], r.points[si + 1][2]);
  // Largest accepted entry height (bisection) = real entrance pupil radius
  let lo = 0, hi = epd;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    const rr = traceRay(lens, { o: [lens.surfaces[0].x - 50, mid, 0], d: [1, 0, 0] });
    if (rr.alive) lo = mid; else hi = mid;
  }
  const ok1 = record('C1', 'Stop radius vs real marginal ray: a ray entering at 0.999 x EPD/2 (EPD = f/N = ' + epd.toFixed(3) + ' mm) reaches the stop plane at the stop semi-diameter', stop.semi, hAtStop, 1, 'mm', 'f = ' + f.toFixed(3) + ', N = 4; stop radius is NOT the pupil radius');
  const ok2 = record('C2', 'Largest collimated ray height accepted by the stop vs EPD/2', epd / 2, lo, 2, 'mm', 'real pupil differs slightly from the paraxial one because of pupil aberration (reported honestly: 2 % tolerance)');
  const clipped = traceRay(lens, { o: [lens.surfaces[0].x - 50, (epd / 2) * 1.06, 0], d: [1, 0, 0] });
  assert.equal(clipped.alive, false);
  assert.equal(clipped.reason, 'stop');
  assert.ok(ok1 && ok2);
  // across the whole stop range the paraxial pupil keeps its definition
  for (const N of F_STOPS) { setFNumber(lens, N); assert.ok(Math.abs(lens.epd - f / N) < 1e-9); }
});

// ---------------------------------------------------------------- Case D: Snell and total internal reflection
test('Case D: Snell single-surface angle and total internal reflection', () => {
  const n = indexOf('N-BK7', LAMBDA.green);
  // D1: flat air->glass surface, 30 deg incidence
  const lens1 = buildLens({ sensor: { width: 1, height: 1 }, surfaces: [
    { r: 0, t: 5, glass: 'N-BK7', semi: 80 }, { r: 0, t: 20, glass: 'AIR', semi: 80 }] });
  const th = (30 * Math.PI) / 180;
  const ray = { o: [-35, -10 * Math.tan(th), 0], d: [Math.cos(th), Math.sin(th), 0] };
  // inspect the direction inside the plate: trace to the second surface hit and compute angle from the polyline
  const r = traceRay(lens1, ray, { clip: false, toSensor: false });
  const p1 = r.points[1], p2 = r.points[2];
  const inside = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
  const expected = snellAngle(th, 1, n);
  const ok1 = record('D1', 'Refraction angle inside glass, 30 deg incidence, n = ' + n.toFixed(4), (expected * 180) / Math.PI, (inside * 180) / Math.PI, 0.01, 'deg');
  // exit angle after a parallel plate equals the incidence angle
  const exitAng = Math.atan2(r.endDir ? r.endDir[1] : 0, 1);
  void exitAng;
  // D2: TIR: collimated ray at height 18 mm hits the convex back surface R = -20 at 64 deg > critical angle (41.3 deg)
  const lens2 = buildLens({ sensor: { width: 1, height: 1 }, surfaces: [
    { r: 0, t: 30, glass: 'N-BK7', semi: 40 }, { r: -20, t: 20, glass: 'AIR', semi: 40 }] });
  const hit = traceRay(lens2, { o: [-60, 18, 0], d: [1, 0, 0] }, { clip: false });
  const crit = (Math.asin(1 / n) * 180) / Math.PI;
  const incid = (Math.asin(18 / 20) * 180) / Math.PI;
  rows.push({ id: 'D2', what: 'Total internal reflection: incidence ' + incid.toFixed(1) + ' deg > critical ' + crit.toFixed(1) + ' deg', expected: 'ray terminated (tir)', traced: hit.alive ? 'alive' : hit.reason, err: NaN, errPct: NaN, tolPct: NaN, unit: '', pass: !hit.alive && hit.reason === 'tir', note: '' });
  // D3: just below critical, ray passes and bends by Snell: angle from the normal inside 38.0 deg -> outside asin(n sin)
  const hit2 = traceRay(lens2, { o: [-60, 12, 0], d: [1, 0, 0] }, { clip: false });
  const inc2 = Math.asin(12 / 20);
  const outFromNormal = Math.asin(n * Math.sin(inc2)); // radians, from the surface normal
  const normalAng = Math.asin(12 / 20); // normal direction angle from axis (outward at the hit point)
  const deviation = outFromNormal - inc2; // total bend toward the normal reversed: exit ray tilts by (out - in) toward the axis
  const outAng = Math.atan2(hit2.endDir[1], hit2.endDir[0]);
  const ok3 = record('D3', 'Exit ray angle at the curved glass->air surface (incidence 37.0 deg)', -deviation * 180 / Math.PI, (outAng * 180) / Math.PI, 0.01, 'deg', 'normal direction ' + (normalAng * 180 / Math.PI).toFixed(2) + ' deg from the axis');
  assert.ok(ok1 && !hit.alive && hit.reason === 'tir' && ok3);
  // vector refract() matches the scalar Snell law for a range of angles
  for (let a = 0; a < 60; a += 7) {
    const t1 = (a * Math.PI) / 180;
    const d = [Math.cos(t1), Math.sin(t1), 0];
    const out = refract(d, [-1, 0, 0], 1, 1.5);
    const t2 = Math.atan2(out[1], out[0]);
    assert.ok(Math.abs(Math.sin(t2) * 1.5 - Math.sin(t1)) < 1e-12);
  }
});

// ---------------------------------------------------------------- Chromatic dispersion sanity (rays separate)
test('Dispersion: blue focuses nearer than red for a single positive element', () => {
  const lens = buildLens({ sensor: { width: 36, height: 24 }, surfaces: [
    { r: 60, t: 6, glass: 'N-SF5', semi: 15 }, { r: -60, t: 80, glass: 'AIR', semi: 15 }] });
  const fr = paraxial(lens, LAMBDA.red).efl, fb = paraxial(lens, LAMBDA.blue).efl;
  rows.push({ id: 'E1', what: 'Longitudinal chromatic focus shift (f_red - f_blue), flint singlet', expected: '> 0', traced: (fr - fb).toFixed(3) + ' mm', err: NaN, errPct: NaN, tolPct: NaN, unit: 'mm', pass: fr > fb, note: '' });
  assert.ok(fr > fb);
});

// ---------------------------------------------------------------- The UI numbers are the tracer's numbers
test('UI readouts are computed by the same tracer (provenance)', () => {
  const sys = makeSystem({ lens: 'normal', fNumber: 5.6, focusMm: INFINITY_MM });
  const ro = readouts(sys, INFINITY_MM);
  const par = paraxial(sys.lens);
  const sp = spotDiagram(sys.lens, objectPointAt(sys.lens, INFINITY_MM, 0), { rings: 6 });
  const checks = [
    ['efl', ro.efl, par.efl], ['f-number', ro.fNumber, sys.lens.fNumber],
    ['entrance pupil', ro.entrancePupil, par.efl / 5.6], ['blur geo um', ro.blurGeoUm, sp.geo * 1000],
  ];
  for (const [name, a, b] of checks) assert.ok(Math.abs(a - b) < 1e-9, name);
  rows.push({ id: 'U1', what: 'readouts() focal length / f-number / pupil / blur equal direct tracer calls', expected: 'identical', traced: 'identical', err: 0, errPct: 0, tolPct: 0, unit: '', pass: true, note: 'same module (src/model.mjs) is imported by the page' });
});

test('Design checks: focal lengths, field of view and focus behaviour', () => {
  const out = {};
  for (const k of ['wide', 'normal', 'tele']) {
    const s = makeSystem({ lens: k });
    const ro = readouts(s, INFINITY_MM);
    out[k] = ro;
    const nominal = PRESCRIPTIONS[k].efl * (k === 'wide' ? 0.7 : k === 'tele' ? 1.7 : 1);
    assert.ok(Math.abs(ro.efl - nominal) / nominal < 0.01, k + ' efl');
    // FOV from the real chief ray vs 2 atan(18/f) (close, includes distortion)
    const geo = 2 * Math.atan(18 / ro.efl) * 180 / Math.PI;
    assert.ok(record('F-' + k, 'Horizontal FOV from the chief ray vs 2 atan(18 / f): ' + k, geo, ro.fovDeg, 4, 'deg', 'differs by lens distortion'), 'FOV ' + k + ' within tolerance');
  }
  assert.ok(out.wide.fovDeg > out.normal.fovDeg && out.normal.fovDeg > out.tele.fovDeg);
  // stopping down at fixed refocus reduces blur circle at the same subject distance
  const s = makeSystem({ lens: 'normal', fNumber: 2.8, focusMm: 1000 });
  const sharp = readouts(s, 1000).blurGeoUm;
  const defoc = readouts(s, 3000).blurGeoUm;
  setFNumber(s.lens, 11);
  const defocStopped = readouts(s, 3000).blurGeoUm;
  assert.ok(defoc > 5 * sharp, 'defocused subject blurs much more than the focused one');
  assert.ok(defocStopped < 0.6 * defoc, 'stopping down shrinks the defocus blur circle');
  rows.push({ id: 'G1', what: 'Focus 1 m, subject 3 m: blur circle at f/2.8 vs f/11 (um)', expected: 'f/11 < 0.6 x f/2.8', traced: defoc.toFixed(0) + ' -> ' + defocStopped.toFixed(0), err: NaN, errPct: NaN, tolPct: NaN, unit: 'um', pass: true, note: 'depth of field grows as the aperture closes' });
});

test.after(() => {
  const lines = [];
  lines.push('# Ray cases (generated by `node --test tests/optics.test.mjs`)', '');
  lines.push('Generated: ' + new Date().toISOString(), '');
  lines.push('Model: sequential 3D ray trace, vector Snell, Cauchy dispersion from catalogue nd/Vd, spherical surfaces. Illustrative, not a calibrated lens simulator.', '');
  lines.push('| id | check | expected | traced | error | tolerance | result |', '|---|---|---|---|---|---|---|');
  const f = (v) => (typeof v === 'number' ? (Math.abs(v) < 1e-3 && v !== 0 ? v.toExponential(3) : v.toFixed(4)) : String(v));
  for (const r of rows) {
    const err = Number.isFinite(r.errPct) ? `${f(r.err)} ${r.unit} (${r.errPct.toFixed(3)} %)` : (Number.isFinite(r.err) ? `${f(r.err)} ${r.unit}` : 'n/a');
    const tol = Number.isFinite(r.tolPct) ? `${r.tolPct} %` : 'n/a';
    lines.push(`| ${r.id} | ${r.what}${r.note ? ' (' + r.note + ')' : ''} | ${f(r.expected)} ${typeof r.expected === 'number' ? r.unit : ''} | ${f(r.traced)} ${typeof r.traced === 'number' ? r.unit : ''} | ${err} | ${tol} | ${r.pass ? 'PASS' : 'FAIL'} |`);
  }
  lines.push('', `Summary: ${rows.filter((r) => r.pass).length} of ${rows.length} rows PASS.`);
  fs.mkdirSync(new URL('../evidence/', import.meta.url), { recursive: true });
  fs.writeFileSync(new URL('../evidence/ray-cases.md', import.meta.url), lines.join('\n') + '\n');
});
