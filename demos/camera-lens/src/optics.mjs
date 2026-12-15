// optics.mjs: sequential geometric-optics ray tracer for the camera-lens explainer.
// Pure module: no DOM, no three.js. Imported by the browser page and by Node tests.
//
// MODEL (also shown in the page's "Model & limits" panel):
//  - Sequential 3D ray tracing through spherical (or flat) refracting surfaces.
//  - Vector form of Snell's law; total internal reflection kills the ray (reported).
//  - Refractive index n(lambda) = A + B / lambda^2 (Cauchy two-term), fitted per glass from the
//    catalogue nd and Abbe number Vd. Approximation: no Sellmeier, no temperature, no coatings.
//  - The aperture stop and every element's clear aperture clip rays. No diffraction, no
//    scattering, no reflection losses, no ghost images, no polarisation.
//  - Optical axis = +x (object on the left, sensor on the right). Transverse = (y, z). Units: mm.

export const LAMBDA = Object.freeze({ red: 0.6563, green: 0.5876, blue: 0.4861 }); // micrometres: C, d, F lines

const CAUCHY_K = 1 / (LAMBDA.blue ** 2) - 1 / (LAMBDA.red ** 2); // nF - nC = B * K

/** Cauchy coefficients from catalogue nd and Abbe number Vd. */
export function cauchyFromNdVd(nd, Vd) {
  const B = (nd - 1) / (Vd * CAUCHY_K);
  const A = nd - B / (LAMBDA.green ** 2);
  return { A, B, nd, Vd };
}

/**
 * Glass catalogue: published nd / Vd of common optical glasses (Schott-type names).
 * These are catalogue-style round values for an illustration, not a data sheet.
 */
export const GLASS_SOURCE = Object.freeze({
  'N-BK7': [1.5168, 64.17],
  'N-SK16': [1.6204, 60.32],
  'N-LAK9': [1.6910, 54.71],
  'N-BAF10': [1.6700, 47.11],
  'N-LAF2': [1.7440, 44.85],
  'F2': [1.6200, 36.37],
  'N-SF5': [1.6727, 32.21],
  'N-SF6': [1.8052, 25.43],
  'SF57': [1.8467, 23.78],
  'FUSED-SILICA': [1.4585, 67.82],
});
export const GLASS = Object.freeze(Object.fromEntries(
  Object.entries(GLASS_SOURCE).map(([k, [nd, Vd]]) => [k, cauchyFromNdVd(nd, Vd)])));

export function indexOf(glass, lambda = LAMBDA.green) {
  if (glass === 'AIR' || glass == null) return 1;
  if (typeof glass === 'number') return glass;
  const g = GLASS[glass];
  if (!g) throw new Error('unknown glass ' + glass);
  return g.A + g.B / (lambda * lambda);
}

// ------------------------------------------------------------------ vectors
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

// ------------------------------------------------------------------ lens model
/**
 * Prescription: { name, efl (nominal), sensor, surfaces: [{ r, t, glass, semi, stop?, label?, element? }] }
 *  r: radius of curvature in mm (+ = centre of curvature on the image side, 0 = flat)
 *  t: axial distance from this surface vertex to the next vertex (mm)
 *  glass: medium AFTER the surface ('AIR' or catalogue name)
 *  semi: clear semi-diameter (mm). The stop surface's semi is set from the f-number.
 */
export function buildLens(prescription, { fNumber = 4, extension = 0 } = {}) {
  const surfaces = prescription.surfaces.map((s) => ({ ...s }));
  const lens = { name: prescription.name, prescription, surfaces, sensor: prescription.sensor, fNumber, extension, bfd: 0 };
  layout(lens);
  lens.par = paraxial(lens);
  if (surfaces.some((x) => x.stop)) setFNumber(lens, fNumber);
  return lens;
}

/** Vertex x positions: sensor plane is at x = 0; the last vertex is `bfd + extension` in front of it. */
function layout(lens) {
  const s = lens.surfaces;
  let total = 0;
  for (let i = 0; i < s.length - 1; i++) total += s[i].t;
  // the last surface's t is the back focal distance to the sensor plane (set by the designer / focusing)
  const lastT = s[s.length - 1].t + (lens.extension || 0);
  let x = -(total + lastT);
  for (let i = 0; i < s.length; i++) {
    s[i].x = x;
    if (i < s.length - 1) x += s[i].t;
  }
  lens.sensorX = 0;
  lens.bfd = lastT;
}

export function setExtension(lens, extension) {
  lens.extension = extension;
  layout(lens);
}

/** Paraxial trace of a ray parallel to the axis from the left. Returns efl, bfl, stop ratio, etc. */
export function paraxial(lens, lambda = LAMBDA.green) {
  const s = lens.surfaces;
  const h0 = 1e-3; // mm
  let h = h0, u = 0, n = 1;
  let hStop = null;
  for (let i = 0; i < s.length; i++) {
    const n2 = indexOf(s[i].glass, lambda);
    const c = s[i].r ? 1 / s[i].r : 0;
    if (s[i].stop) hStop = h; // height at the stop (stop is a flat surface in air)
    u = (n * u - h * c * (n2 - n)) / n2;
    n = n2;
    if (i < s.length - 1) h += s[i].t * u;
  }
  const efl = -h0 / u; // image-space slope
  const bfl = -h / u; // from last vertex to paraxial focus (before extension)
  return { efl, bfl, stopRatio: hStop / h0, u };
}

/** Entrance pupil diameter = efl / N. Stop semi-diameter = (EPD / 2) * (h_stop / h_first). */
export function setFNumber(lens, N) {
  lens.fNumber = N;
  const epd = lens.par.efl / N;
  const stop = lens.surfaces.find((s) => s.stop);
  stop.semi = Math.min(stop.maxSemi ?? Infinity, (epd / 2) * lens.par.stopRatio);
  lens.epd = epd;
  return lens;
}

/** Largest f-number rule check: smallest N whose stop still fits the physical stop opening. */
export function minFNumber(lens) {
  const stop = lens.surfaces.find((s) => s.stop);
  const semiMax = stop.maxSemi ?? stop.semi;
  return lens.par.efl / (2 * semiMax / lens.par.stopRatio);
}

// ------------------------------------------------------------------ refraction

/** Vector Snell refraction. d: unit incident direction, N: unit normal (any sign). Returns direction or null on TIR. */
export function refract(d, N, n1, n2) {
  let c = -dot(d, N);
  let nn = N;
  if (c < 0) { nn = [-N[0], -N[1], -N[2]]; c = -c; }
  const eta = n1 / n2;
  const k = 1 - eta * eta * (1 - c * c);
  if (k < 0) return null; // total internal reflection
  const m = eta * c - Math.sqrt(k);
  return [eta * d[0] + m * nn[0], eta * d[1] + m * nn[1], eta * d[2] + m * nn[2]];
}

/** Intersect ray (o, d) with surface s. Returns { t, p, N } or null. */
function hit(o, d, s) {
  if (!s.r) {
    if (Math.abs(d[0]) < 1e-12) return null;
    const t = (s.x - o[0]) / d[0];
    return { t, p: [o[0] + t * d[0], o[1] + t * d[1], o[2] + t * d[2]], N: [1, 0, 0] };
  }
  const cx = s.x + s.r;
  const oc = [o[0] - cx, o[1], o[2]];
  const B = dot(d, oc);
  const C = dot(oc, oc) - s.r * s.r;
  const disc = B * B - C;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t = s.r > 0 ? -B - sq : -B + sq;
  const p = [o[0] + t * d[0], o[1] + t * d[1], o[2] + t * d[2]];
  const N = [(p[0] - cx) / s.r, p[1] / s.r, p[2] / s.r];
  return { t, p, N };
}

/**
 * Trace one ray through the lens.
 * ray: { o: [x,y,z], d: [dx,dy,dz] }
 * opts: { lambda, clip: true }
 * Returns { points, alive, reason, blockedAt, endDir } where points are the polyline vertices ending at the sensor plane if alive.
 */
export function traceRay(lens, ray, { lambda = LAMBDA.green, clip = true, toSensor = true } = {}) {
  const s = lens.surfaces;
  let o = ray.o.slice();
  let d = norm(ray.d);
  const points = [o.slice()];
  let n = 1;
  for (let i = 0; i < s.length; i++) {
    const h = hit(o, d, s[i]);
    if (!h || h.t <= 0) return { points, alive: false, reason: 'miss', blockedAt: i };
    const rr = Math.hypot(h.p[1], h.p[2]);
    if (clip && rr > s[i].semi) {
      points.push(h.p);
      return { points, alive: false, reason: s[i].stop ? 'stop' : 'vignette', blockedAt: i };
    }
    const n2 = indexOf(s[i].glass, lambda);
    points.push(h.p);
    if (!s[i].stop) {
      const nd = refract(d, h.N, n, n2);
      if (!nd) return { points, alive: false, reason: 'tir', blockedAt: i };
      d = norm(nd);
    }
    o = h.p;
    n = n2;
  }
  if (toSensor) {
    if (Math.abs(d[0]) < 1e-12) return { points, alive: false, reason: 'parallel' };
    const t = (lens.sensorX - o[0]) / d[0];
    const p = [o[0] + t * d[0], o[1] + t * d[1], o[2] + t * d[2]];
    points.push(p);
  }
  return { points, alive: true, endDir: d, lambda };
}

// ------------------------------------------------------------------ aiming

/** Position where the ray crosses the stop plane (or null). */
function stopCrossing(lens, ray, lambda) {
  const r = traceRay(lens, ray, { lambda, clip: false, toSensor: false });
  const si = lens.surfaces.findIndex((x) => x.stop);
  if (r.points.length < si + 2 || (!r.alive && (r.blockedAt ?? 99) < si)) return null;
  return r.points[si + 1];
}

/**
 * Build a ray from an object point that passes through stop coordinates (py, pz) (mm, in the stop plane).
 * Newton iteration on the ray direction. Returns { o, d } or null when it cannot be aimed (TIR upstream).
 */
export function aimRay(lens, objectPoint, py, pz, lambda = LAMBDA.green) {
  const stop = lens.surfaces.find((x) => x.stop);
  const sx = stop.x;
  const x1 = lens.surfaces[0].x;
  const O = objectPoint;
  // Unknowns: where the ray crosses the plane of the first vertex (well conditioned for near and far objects).
  const ratio = lens.par.stopRatio;
  const k = (x1 - O[0]) / (sx - O[0]);
  let a = O[1] + (0 - O[1]) * k + py / ratio;
  let b = O[2] + (0 - O[2]) * k + pz / ratio;
  const mk = (ya, za) => ({ o: O, d: norm([x1 - O[0], ya - O[1], za - O[2]]) });
  for (let it = 0; it < 14; it++) {
    const p = stopCrossing(lens, mk(a, b), lambda);
    if (!p) return null;
    const ey = p[1] - py, ez = p[2] - pz;
    if (Math.hypot(ey, ez) < 1e-7) break;
    const e = 1e-4;
    const p1 = stopCrossing(lens, mk(a + e, b), lambda);
    const p2 = stopCrossing(lens, mk(a, b + e), lambda);
    if (!p1 || !p2) return null;
    const m11 = (p1[1] - p[1]) / e, m12 = (p2[1] - p[1]) / e;
    const m21 = (p1[2] - p[2]) / e, m22 = (p2[2] - p[2]) / e;
    const det = m11 * m22 - m12 * m21;
    if (Math.abs(det) < 1e-12) return null;
    a -= (m22 * ey - m12 * ez) / det;
    b -= (-m21 * ey + m11 * ez) / det;
  }
  return mk(a, b);
}

/** Hexapolar pupil sampling: returns [{u, v}] in the unit disc. */
export function pupilSamples(rings = 5) {
  const out = [{ u: 0, v: 0 }];
  for (let r = 1; r <= rings; r++) {
    const k = 6 * r;
    for (let i = 0; i < k; i++) {
      const a = (2 * Math.PI * i) / k;
      out.push({ u: (r / rings) * Math.cos(a), v: (r / rings) * Math.sin(a) });
    }
  }
  return out;
}

/** Object point for a source at distance `dist` (mm in front of the first vertex) and field height `h` (mm, +y). */
export function objectPointAt(lens, dist, h = 0) {
  return [lens.surfaces[0].x - dist, h, 0];
}

/**
 * Spot diagram on the sensor plane for one object point. Returns { hits: [{y,z,lambda,u,v}], centroid, rms, geo, blocked }.
 * `geo` is the diameter of the circle (about the centroid) containing 90 percent of the traced rays.
 */
export function spotDiagram(lens, objectPoint, { rings = 6, lambdas = [LAMBDA.green], pupilScale = 1 } = {}) {
  const stop = lens.surfaces.find((x) => x.stop);
  const samples = pupilSamples(rings);
  const hits = [];
  let blocked = 0, total = 0;
  for (const lam of lambdas) {
    for (const { u, v } of samples) {
      total++;
      const ray = aimRay(lens, objectPoint, u * stop.semi * 0.999 * pupilScale, v * stop.semi * 0.999 * pupilScale, lam);
      if (!ray) { blocked++; continue; }
      const r = traceRay(lens, ray, { lambda: lam });
      if (!r.alive) { blocked++; continue; }
      const p = r.points[r.points.length - 1];
      hits.push({ y: p[1], z: p[2], lambda: lam, u, v });
    }
  }
  return { hits, blocked, total, ...spotStats(hits) };
}

export function spotStats(hits) {
  if (!hits.length) return { centroid: [0, 0], rms: NaN, geo: NaN };
  let cy = 0, cz = 0;
  for (const h of hits) { cy += h.y; cz += h.z; }
  cy /= hits.length; cz /= hits.length;
  const rad = hits.map((h) => Math.hypot(h.y - cy, h.z - cz)).sort((a, b) => a - b);
  let s2 = 0;
  for (const r of rad) s2 += r * r;
  const rms = Math.sqrt(s2 / rad.length);
  const geo = 2 * rad[Math.min(rad.length - 1, Math.floor(0.9 * rad.length))];
  return { centroid: [cy, cz], rms, geo };
}

// ------------------------------------------------------------------ focusing

/**
 * Paraxial image distance behind the last vertex for an on-axis object at `dist` mm in front of the first vertex.
 * Computed by tracing a very small-height real ray (heights ~1e-3 of the stop) and intersecting it with the axis.
 */
export function paraxialImageBehindLast(lens, dist, lambda = LAMBDA.green) {
  const O = objectPointAt(lens, dist, 0);
  const ray = aimRay(lens, O, 1e-3, 0, lambda);
  const r = traceRay(lens, ray, { lambda, clip: false, toSensor: true });
  const n = r.points.length;
  const p = r.points[n - 2]; // last vertex hit
  const dir = r.endDir;
  const lastVertexX = lens.surfaces[lens.surfaces.length - 1].x;
  // axis crossing: y(t) = p.y + t * dir.y = 0 -> x = p.x - p.y * dir.x / dir.y
  return p[0] - (p[1] * dir[0]) / dir[1] - lastVertexX;
}

/**
 * Focus the lens on an object at `dist` (mm from the first vertex): set the extension so the paraxial image falls on the sensor.
 * Unit focusing: the whole lens cell slides forward relative to the fixed sensor.
 */
export function focusOn(lens, dist, { best = true } = {}) {
  // Distance convention (used everywhere): `dist` is measured from the FRONT VERTEX AS IT IS AT THE CURRENT FOCUS.
  // The lens cell moves when focusing, so the object position is re-derived from the moved vertex at every step.
  setExtension(lens, 0);
  const imgInf = paraxialImageBehindLast(lens, 1e7);
  // Design focus (extension 0) is the optimised infinity position. A nearer subject needs the lens cell moved
  // away from the sensor by the difference of the paraxial image distances. Fixed-point iteration, because the
  // subject distance is measured from the vertex that moves with the extension.
  let ext = 0;
  for (let i = 0; i < 6; i++) { setExtension(lens, ext); ext = paraxialImageBehindLast(lens, dist) - imgInf; }
  if (best) {
    // "autofocus": refine around the paraxial estimate by minimising the on-axis RMS spot (golden-section search).
    const f = (e) => { setExtension(lens, e); return spotDiagram(lens, objectPointAt(lens, dist, 0), { rings: 4 }).rms; };
    let lo = ext - 0.8, hi = ext + 0.8;
    const g = (Math.sqrt(5) - 1) / 2;
    let c = hi - g * (hi - lo), d = lo + g * (hi - lo), fc = f(c), fd = f(d);
    for (let i = 0; i < 22; i++) {
      if (fc < fd) { hi = d; d = c; fd = fc; c = hi - g * (hi - lo); fc = f(c); }
      else { lo = c; c = d; fc = fd; d = lo + g * (hi - lo); fd = f(d); }
    }
    ext = (lo + hi) / 2;
  }
  setExtension(lens, ext);
  lens.focusDistance = dist;
  return ext;
}

/** Blur diameter (90 percent geometric spot) on the sensor for an on-axis object at `dist`, with the lens focused at lens.focusDistance. */
export function blurDiameterOnAxis(lens, dist, opts = {}) {
  const sp = spotDiagram(lens, objectPointAt(lens, dist, 0), { rings: 6, ...opts });
  return sp;
}

/** Horizontal field of view (degrees) for the sensor width, using the real chief ray on the sensor edge. */
export function fieldOfView(lens, dist = 1e7) {
  // find the object field angle whose chief ray lands on the sensor half-width
  const target = lens.sensor.width / 2;
  const f = (ang) => {
    const O = [lens.surfaces[0].x - dist, 0, 0];
    // object point at angle `ang`
    const P = [O[0], Math.tan(ang) * dist, 0];
    const ray = aimRay(lens, P, 0, 0);
    if (!ray) return NaN;
    const r = traceRay(lens, ray, { clip: false });
    return r.points[r.points.length - 1][1] - 0;
  };
  // image height is negative for positive angle (inverted); use magnitude
  let lo = 0.01, hi = 1.2;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const y = Math.abs(f(mid));
    if (!(y < target)) hi = mid; else lo = mid;
  }
  return { halfAngleDeg: (lo * 180) / Math.PI, fullDeg: (2 * lo * 180) / Math.PI };
}

// ------------------------------------------------------------------ closed-form helpers (used by tests)

/** Lensmaker's equation for a thick lens in air: 1/f = (n-1)[1/R1 - 1/R2 + (n-1)d/(n R1 R2)] */
export function lensmakerFocal(n, R1, R2, d) {
  return 1 / ((n - 1) * (1 / R1 - 1 / R2 + ((n - 1) * d) / (n * R1 * R2)));
}

/** Snell's law refraction angle (radians) for incidence angle, n1 -> n2. NaN for TIR. */
export function snellAngle(theta1, n1, n2) {
  const s = (n1 / n2) * Math.sin(theta1);
  return Math.abs(s) > 1 ? NaN : Math.asin(s);
}

/** Scale all lengths of a prescription (focal length scales with it). */
export function scalePrescription(p, k, name) {
  return {
    ...p,
    name: name ?? p.name,
    surfaces: p.surfaces.map((s) => ({ ...s, r: s.r * k, t: s.t * k, semi: s.semi * k, maxSemi: s.maxSemi ? s.maxSemi * k : undefined })),
  };
}
