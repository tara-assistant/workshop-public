// lensmesh.js: builds the 3D camera lens from the SAME prescription the ray tracer uses.
// Axis = +x (object on the left, sensor on the right), units mm. Glass surfaces are true spherical caps
// (LatheGeometry from the sag of each surface); the barrel, iris, focus ring, mount and sensor are procedural.
import * as THREE from 'three';

const TAU = Math.PI * 2;
const SEG = 128;

export const PART_INFO = {
  A: { title: 'Front group A: positive meniscus (L1)', group: 'A', text: 'The front element gathers light from a wide cone of the scene and starts bending it inwards. A strongly curved positive meniscus keeps the angle of incidence low, which limits aberrations at the rim of the field.' },
  B: { title: 'Group B: cemented doublet (L2 + L3)', group: 'B', text: 'A crown glass element glued to a flint glass element. Crown and flint disperse colours differently, so the pair cancels most of the colour fringing the first group adds. On its own this doublet is slightly diverging (traced focal length about -94 mm): it spreads the beam a little and trades some power for a flatter, cleaner image. Its strongly curved last surface faces the stop.' },
  stop: { title: 'Aperture stop: 9-blade iris', group: 'S', text: 'The iris sets the width of the light cone that reaches every point of the sensor (the f-number N = focal length / entrance pupil). Closing it lets only the central rays through: darker image, but less spherical aberration and more depth of field.' },
  C: { title: 'Group C: cemented doublet (L4 + L5)', group: 'C', text: 'Mirror image of group B on the other side of the stop. A flint element then a crown element, cemented; alone it is weakly diverging too (traced focal length about -189 mm), so the positive power comes from groups A and D. The symmetric layout around the stop cancels coma and distortion, which is the main idea behind Gauss-type normal lenses.' },
  D: { title: 'Rear group D: biconvex element (L6)', group: 'D', text: 'The last element flattens the field and brings the converging cone down to the sensor. When you focus, the whole lens unit slides away from or towards the sensor so that the image of the subject falls exactly on it.' },
  focus: { title: 'Focus ring and helicoid', group: 'F', text: 'Turning the ring drives a helicoid thread that moves the lens unit along the axis (unit focusing). The scale shows the subject distance the lens is focused on. The ring turns when you change the focus slider.' },
  mount: { title: 'Bayonet mount', group: 'M', text: 'The metal bayonet locks the lens to the camera body at a fixed distance from the sensor (the flange distance). Contacts carry power and data. It stays fixed while the lens unit moves in and out for focus.' },
  sensor: { title: 'Sensor and filter stack', group: 'Z', text: 'Cover glass and infrared/low-pass filter sit in front of the silicon sensor. The sensor plane is where the ray tracer ends every ray; the image is sharp when the rays of one subject point meet there.' },
};

const GLASS_SECTION = { 'N-LAK9': 0x7cc4ff, 'N-SK16': 0x7fe0b4, 'SF57': 0xffd37a, 'N-BK7': 0x9cc0ff };
const GLASS_TINT = { 'N-LAK9': 0xcfe6ff, 'N-SK16': 0xd9f3e6, 'SF57': 0xfff0cf, 'N-BK7': 0xe3efff };

function sagAt(R, h) { if (!R) return 0; const s = Math.sign(R); return R - s * Math.sqrt(Math.max(0, R * R - h * h)); }

function profile(R, semi, xv, n = 40, reverse = false) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const h = semi * Math.sin(u * Math.PI / 2); // denser near the rim
    pts.push(new THREE.Vector2(h, xv + sagAt(R, h)));
  }
  return reverse ? pts.reverse() : pts;
}

function lathe(points, material, segs = SEG, phiStart = 0, phiLength = TAU) {
  const g = new THREE.LatheGeometry(points, segs, phiStart, phiLength);
  g.rotateZ(-Math.PI / 2); // lathe axis Y -> +X
  const m = new THREE.Mesh(g, material);
  m.castShadow = false;
  return m;
}

function ring(rIn, rOut, x, material, facing = 1) {
  const g = new THREE.RingGeometry(rIn, rOut, SEG, 1);
  g.rotateY(facing > 0 ? Math.PI / 2 : -Math.PI / 2);
  g.translate(x, 0, 0);
  return new THREE.Mesh(g, material);
}

/** Tube between x0 and x1 with stepped outer radius (rO0 at x0, rO1 at x1) and inner radius rIn. */
function tube(x0, x1, rO0, rO1, rIn, material, { caps = true, inner = material } = {}) {
  const g = new THREE.Group();
  g.add(lathe([new THREE.Vector2(rO0, x0), new THREE.Vector2(rO1, x1)], material));
  g.add(lathe([new THREE.Vector2(rIn, x1), new THREE.Vector2(rIn, x0)], inner));
  if (caps) { g.add(ring(rIn, rO0, x0, material, -1)); g.add(ring(rIn, rO1, x1, material, 1)); }
  return g;
}

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * Build the model for a prescription.
 * opts: { clipPlanes: THREE.Plane[] (shared, mutated by the app), scale: number }
 */
export function buildLensModel(prescription, { clipPlanes = [], scale = 1 } = {}) {
  const S = prescription.surfaces;
  const root = new THREE.Group();
  const disposables = [];
  const track = (o) => { disposables.push(o); return o; };
  const parts = {}; // id -> { group: THREE.Group, baseX: number, meshes: [] }
  const groupOffsets = {}; // explode offset in units of `step`
  const clip = clipPlanes;

  // ---- materials
  const anodised = track(new THREE.MeshStandardMaterial({ color: 0x1b1d21, metalness: 0.85, roughness: 0.38, side: THREE.DoubleSide, clippingPlanes: clip, clipShadows: true }));
  const anodisedInner = track(new THREE.MeshStandardMaterial({ color: 0x050506, metalness: 0.2, roughness: 0.9, side: THREE.DoubleSide, clippingPlanes: clip }));
  const alu = track(new THREE.MeshStandardMaterial({ color: 0xc8ccd4, metalness: 1, roughness: 0.28, side: THREE.DoubleSide, clippingPlanes: clip }));
  const brass = track(new THREE.MeshStandardMaterial({ color: 0xd2a45a, metalness: 1, roughness: 0.3, clippingPlanes: clip }));
  const rubber = track(new THREE.MeshStandardMaterial({ color: 0x0c0c0e, metalness: 0, roughness: 0.92, side: THREE.DoubleSide, clippingPlanes: clip }));
  const edgeBlack = track(new THREE.MeshStandardMaterial({ color: 0x08090a, metalness: 0, roughness: 0.85, side: THREE.DoubleSide, clippingPlanes: clip }));
  const bladeMat = track(new THREE.MeshStandardMaterial({ color: 0x0f1013, metalness: 0.9, roughness: 0.32, side: THREE.DoubleSide, clippingPlanes: clip }));
  const redDot = track(new THREE.MeshStandardMaterial({ color: 0xd8262b, metalness: 0.2, roughness: 0.4 }));
  // bore of the barrel: a lighter matte finish so the inside reads clearly in the cutaway
  const innerShell = track(new THREE.MeshStandardMaterial({ color: 0x59626f, metalness: 0.1, roughness: 0.72, side: THREE.DoubleSide, clippingPlanes: clip, clipShadows: true }));
  const T = (x0, x1, rO0, rO1, rIn, mat, o = {}) => tube(x0, x1, rO0, rO1, rIn, mat, { ...o, inner: mat === anodised ? innerShell : mat });
  const rimLine = track(new THREE.LineBasicMaterial({ color: 0xa8d6ff, transparent: true, opacity: 0.85, depthWrite: false, clippingPlanes: clip }));
  const sectionLine = track(new THREE.LineBasicMaterial({ color: 0xd9eeff, transparent: true, opacity: 0.95, depthWrite: false }));
  const sections = []; // flat cut faces of the glass in the z = 0 plane, visible only in the cutaway

  function glassMat(tint, opacity) {
    return track(new THREE.MeshPhysicalMaterial({
      color: tint, metalness: 0, roughness: 0.03, transparent: true, opacity, depthWrite: false,
      side: THREE.DoubleSide, clippingPlanes: clip, envMapIntensity: 1.5, clearcoat: 1, clearcoatRoughness: 0.04,
      iridescence: 0.7, iridescenceIOR: 1.38, iridescenceThicknessMinimum: 120, iridescenceThicknessMaximum: 420, specularIntensity: 1,
    }));
  }

  // ---- scale ring textures (engraved numbers)
  const focusTex = track(canvasTexture(2048, 160, (g, w, h) => {
    g.fillStyle = '#0d0e10'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#e9edf2'; g.font = '600 56px Inter, sans-serif'; g.textAlign = 'center';
    const marks = ['0.5', '0.7', '1', '1.5', '3', '\u221e'];
    marks.forEach((m, i) => { const x = 160 + i * 190; g.fillText(m, x, 98); g.fillRect(x - 2, 112, 4, 34); });
    g.fillStyle = '#d8262b'; g.fillRect(1010, 8, 8, 40);
    g.fillStyle = '#9aa1ab'; g.font = '500 30px Inter, sans-serif'; g.fillText('m', 1140, 46);
  }));
  focusTex.wrapS = THREE.RepeatWrapping;
  const apTex = track(canvasTexture(2048, 120, (g, w, h) => {
    g.fillStyle = '#0d0e10'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f2c14e'; g.font = '600 48px Inter, sans-serif'; g.textAlign = 'center';
    ['2.8', '4', '5.6', '8', '11', '16'].forEach((m, i) => { const x = 160 + i * 190; g.fillText(m, x, 70); g.fillRect(x - 2, 84, 4, 26); });
  }));

  // ---- geometry per group
  const xs = S.map((s) => s.x);
  const semiOf = (i) => S[i].semi;
  function addPart(id, group = new THREE.Group()) {
    const p = { id, group, baseX: 0, meshes: [] };
    parts[id] = p; root.add(group);
    group.userData.partId = id;
    return p;
  }

  // Elements: [surface indices front, back, front shared?]
  const elements = [
    { id: 'L1', part: 'A', f: 0, b: 1, glass: S[0].glass, skipFront: false },
    { id: 'L2', part: 'B', f: 2, b: 3, glass: S[2].glass, skipFront: false },
    { id: 'L3', part: 'B', f: 3, b: 4, glass: S[3].glass, skipFront: true },
    { id: 'L4', part: 'C', f: 6, b: 7, glass: S[6].glass, skipFront: false },
    { id: 'L5', part: 'C', f: 7, b: 8, glass: S[7].glass, skipFront: true },
    { id: 'L6', part: 'D', f: 9, b: 10, glass: S[9].glass, skipFront: false },
  ];
  for (const id of ['A', 'B', 'stop', 'C', 'D']) addPart(id);
  const elementMeshes = {};
  for (const el of elements) {
    const sf = S[el.f], sb = S[el.b];
    const rimOut = Math.max(sf.semi, sb.semi) + 0.55 * scale;
    const mat = glassMat(GLASS_TINT[el.glass] ?? 0xe0ecff, el.glass === 'SF57' ? 0.42 : 0.32);
    const g = new THREE.Group();
    // thin outlines along the clear-aperture rim of each surface and along the profile, so the glass reads in the cutaway
    const circle = (x, rad) => { const pts = []; for (let k = 0; k < 96; k++) { const a = k / 96 * TAU; pts.push(new THREE.Vector3(x, Math.cos(a) * rad, Math.sin(a) * rad)); } const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), rimLine); l.userData.noPick = true; return l; };
    g.add(circle(sf.x + sagAt(sf.r, sf.semi), sf.semi), circle(sb.x + sagAt(sb.r, sb.semi), sb.semi));
    {
      // meridional cross-section of the element: the classic lens diagram, drawn on the cut plane
      const zc = -0.03 * scale, N = 48, hOut = Math.max(sf.semi, sb.semi) + 0.55 * scale;
      const xfE = sf.x + sagAt(sf.r, sf.semi), xbE = sb.x + sagAt(sb.r, sb.semi);
      const front = [], back = [];
      for (let k = 0; k <= N; k++) { const h = -sf.semi + 2 * sf.semi * k / N; front.push([sf.x + sagAt(sf.r, h), h]); }
      for (let k = 0; k <= N; k++) { const h = sb.semi - 2 * sb.semi * k / N; back.push([sb.x + sagAt(sb.r, h), h]); }
      const poly = [...front, [xfE, hOut], [xbE, hOut], ...back, [xbE, -hOut], [xfE, -hOut]];
      const shp = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, y)));
      const fill = new THREE.Mesh(new THREE.ShapeGeometry(shp), track(new THREE.MeshBasicMaterial({ color: GLASS_SECTION[el.glass] ?? 0x9fc4ee, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })));
      fill.position.z = zc;
      const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(poly.map(([x, y]) => new THREE.Vector3(x, y, zc))), sectionLine);
      fill.userData.noPick = true; outline.userData.noPick = true;
      fill.visible = outline.visible = false;
      g.add(fill, outline); sections.push(fill, outline);
    }
    if (!el.skipFront) g.add(lathe(profile(sf.r, sf.semi, sf.x), mat));
    g.add(lathe(profile(sb.r, sb.semi, sb.x), mat));
    // flat bevel annulus from the clear aperture to the ground edge, front and back
    const xfEdge = sf.x + sagAt(sf.r, sf.semi), xbEdge = sb.x + sagAt(sb.r, sb.semi);
    // ground rim (blackened cylinder) between the front and back rim positions
    const x0 = Math.min(xfEdge, xbEdge), x1 = Math.max(xfEdge, xbEdge);
    const rim = lathe([new THREE.Vector2(rimOut, x0), new THREE.Vector2(rimOut, x1)], edgeBlack);
    g.add(rim);
    if (!el.skipFront) g.add(ring(sf.semi, rimOut, xfEdge, edgeBlack, -1));
    g.add(ring(sb.semi, rimOut, xbEdge, edgeBlack, 1));
    parts[el.part].group.add(g);
    parts[el.part].meshes.push(g);
    elementMeshes[el.id] = g;
  }

  // ---- cells (barrel segments) around each glass group
  const rBar = (i) => semiOf(i) + 0.55 * scale;
  const wall = 1.6 * scale;
  const cellA = T(xs[0] - 4.2 * scale, xs[1] + 3.6 * scale, rBar(0) + wall * 1.6, rBar(0) + wall * 1.3, rBar(0), anodised);
  const lipA = ring(semiOf(0) * 0.985, rBar(0) + wall * 1.6, xs[0] - 4.2 * scale, anodised, -1); // front retaining ring
  parts.A.group.add(cellA); parts.A.group.add(lipA);
  // front filter thread: a thin ring
  const filterThread = T(xs[0] - 8 * scale, xs[0] - 4.2 * scale, rBar(0) + wall * 1.6, rBar(0) + wall * 1.6, rBar(0) + wall * 0.8, anodised);
  parts.A.group.add(filterThread);
  // red index dot on the front cell
  const dot = new THREE.Mesh(new THREE.CylinderGeometry(0.9 * scale, 0.9 * scale, 0.5 * scale, 24), redDot);
  dot.rotation.x = Math.PI / 2;
  dot.position.set(xs[0] + 1.5 * scale, 0, rBar(0) + wall * 1.6);
  parts.A.group.add(dot);

  const rBmax = Math.max(rBar(2), rBar(4));
  const cellB = T(xs[2] - 2.4 * scale, xs[5] - 1.0 * scale, rBmax + wall * 1.4, rBmax + wall * 1.4, rBmax, anodised);
  parts.B.group.add(cellB);

  // iris module: housing + 9 blades + aperture ring
  const stopIdx = S.findIndex((s) => s.stop);
  const sx = xs[stopIdx];
  const irisOuter = rBmax + wall * 2.0;
  const irisHousing = T(sx - 1.5 * scale, sx + 1.8 * scale, irisOuter, irisOuter, rBmax * 0.78, anodised);
  parts.stop.group.add(irisHousing);
  const apertureRingMesh = new THREE.Mesh(new THREE.CylinderGeometry(irisOuter + 0.5 * scale, irisOuter + 0.5 * scale, 3.6 * scale, 160, 1, true), track(new THREE.MeshStandardMaterial({ map: apTex, metalness: 0.4, roughness: 0.55, side: THREE.DoubleSide, clippingPlanes: clip })));
  apertureRingMesh.rotation.z = Math.PI / 2;
  apertureRingMesh.position.x = sx + 0.15 * scale;
  parts.stop.group.add(apertureRingMesh);
  const apRingCaps = [ring(irisOuter - 0.2, irisOuter + 0.5 * scale, sx - 1.65 * scale, rubber, -1), ring(irisOuter - 0.2, irisOuter + 0.5 * scale, sx + 1.95 * scale, rubber, 1)];
  apRingCaps.forEach((m) => parts.stop.group.add(m));
  const NB = 9;
  const blades = [];
  const bladeLen = 1.25 * (S[stopIdx].maxSemi ?? S[stopIdx].semi);
  const bladeDepth = (rBmax * 0.78 - (S[stopIdx].maxSemi ?? S[stopIdx].semi)) + 3.5 * scale;
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-bladeLen / 2, 0); bladeShape.lineTo(bladeLen / 2, 0);
  bladeShape.lineTo(bladeLen / 2, bladeDepth); bladeShape.lineTo(-bladeLen / 2, bladeDepth); bladeShape.closePath();
  const bladeGeo = track(new THREE.ShapeGeometry(bladeShape));
  const bladeThick = 0.07 * scale;
  const bladeFrame = new THREE.Group();
  bladeFrame.position.x = sx;
  for (let k = 0; k < NB; k++) {
    const pivot = new THREE.Group();
    pivot.rotation.x = (k / NB) * TAU; // rotate about the axis
    const mesh = new THREE.Mesh(bladeGeo, bladeMat);
    // bladeGeo lies in the XY plane (x along tangent, y outward); we need: tangent along z, outward along y, thin in x
    mesh.rotation.y = Math.PI / 2;
    mesh.position.x = ((k % 3) - 1) * bladeThick * 1.6;
    pivot.add(mesh);
    bladeFrame.add(pivot);
    blades.push(mesh);
  }
  parts.stop.group.add(bladeFrame);
  function setIris(radius) {
    for (const b of blades) b.position.y = radius; // blade inner edge tangent to a circle of this radius
  }
  setIris(S[stopIdx].semi);

  const rCmax = Math.max(rBar(6), rBar(7), rBar(8));
  const cellC = T(xs[6] - 2.0 * scale, xs[8] + 1.8 * scale, rCmax + wall * 1.4, rCmax + wall * 1.4, rCmax, anodised);
  parts.C.group.add(cellC);

  const rD = rBar(9);
  const lastX = xs[10];
  const cellD = T(xs[9] - 2.2 * scale, lastX + 4.2 * scale, rD + wall * 1.2, rD + wall * 1.1, rD, anodised);
  parts.D.group.add(cellD);
  // rear barrel: slides inside the mount throat when the lens focuses
  const flange = 17 * scale, fl0 = 3.2 * scale;
  const rearTube = T(lastX + 4.2 * scale, -flange - fl0 * 0.4, rD + wall * 1.1, rD + wall * 1.1, rD, anodised);
  parts.D.group.add(rearTube);

  // ---- outer sleeves tying the cells together + focus ring
  const sleeveR = Math.max(rBmax, rCmax, rBar(0)) + wall * 2.6;
  const sleeveB = T(xs[2] - 2.4 * scale, xs[5] - 1.0 * scale, sleeveR, sleeveR, rBmax + wall * 1.4, anodised, { caps: false });
  parts.B.group.add(sleeveB);
  const sleeveC = T(xs[stopIdx] + 2.0 * scale, xs[8] + 1.8 * scale, sleeveR, sleeveR, rCmax + wall * 1.4, anodised, { caps: false });
  parts.C.group.add(sleeveC);

  // focus ring: knurled rubber band + engraved scale band
  const focusX0 = xs[8] - 1.2 * scale, focusX1 = lastX + 3.0 * scale;
  const focusGroup = new THREE.Group();
  const ringR = sleeveR + 0.8 * scale;
  const knurl = new THREE.CylinderGeometry(ringR, ringR, focusX1 - focusX0, 192, 1, true);
  const pos = knurl.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const col = i % 193; // radialSegments + 1 per row
    const bump = (col % 3 === 0) ? 0.55 * scale : 0;
    const px = pos.getX(i), pz = pos.getZ(i), r = Math.hypot(px, pz);
    const k = (r + bump) / r;
    pos.setX(i, px * k); pos.setZ(i, pz * k);
  }
  knurl.computeVertexNormals();
  knurl.rotateZ(Math.PI / 2);
  knurl.translate((focusX0 + focusX1) / 2, 0, 0);
  const knurlMesh = new THREE.Mesh(knurl, rubber);
  focusGroup.add(knurlMesh);
  const scaleBand = new THREE.Mesh(new THREE.CylinderGeometry(ringR + 0.1 * scale, ringR + 0.1 * scale, 4.2 * scale, 192, 1, true), track(new THREE.MeshStandardMaterial({ map: focusTex, metalness: 0.3, roughness: 0.5, side: THREE.DoubleSide, clippingPlanes: clip })));
  scaleBand.rotation.z = Math.PI / 2;
  scaleBand.position.x = focusX0 - 1.2 * scale;
  focusGroup.add(scaleBand);
  focusGroup.add(ring(sleeveR - 0.1, ringR + 0.55 * scale, focusX0, rubber, -1));
  focusGroup.add(ring(sleeveR - 0.1, ringR + 0.55 * scale, focusX1, rubber, 1));
  // the rotating part is the knurl + scale; wrap them so we can spin them
  const spin = new THREE.Group();
  spin.add(knurlMesh); spin.add(scaleBand);
  focusGroup.add(spin);
  const innerFocusTube = T(focusX0, focusX1, sleeveR, sleeveR, rD + wall * 1.1, alu, { caps: false });
  focusGroup.add(innerFocusTube);
  addPart('focus', focusGroup);

  // ---- fixed side: mount (does not move with focus) and sensor stack
  const mountGroup = new THREE.Group();
  const fl = 3.2 * scale;
  const mountX = -flange - fl; // mount face sits one flange distance in front of the sensor
  const mountR = sleeveR * 1.12;
  const mountBody = T(mountX, mountX + fl, mountR, mountR, rD + wall * 0.6, alu);
  mountGroup.add(mountBody);
  // throat tube lens barrel slides into
  const throat = T(mountX - 5 * scale, mountX, sleeveR * 0.96, sleeveR * 0.96, rD + wall * 1.4, anodised, { caps: false });
  mountGroup.add(throat);
  // three bayonet lugs
  for (let k = 0; k < 3; k++) {
    const a0 = (k / 3) * TAU + 0.25;
    const lug = new THREE.CylinderGeometry(mountR + 1.8 * scale, mountR + 1.8 * scale, fl * 0.8, 40, 1, false, a0, 0.75);
    lug.rotateZ(Math.PI / 2); lug.translate(mountX + fl * 0.5, 0, 0);
    mountGroup.add(new THREE.Mesh(lug, brass));
  }
  // electrical contact pins
  for (let k = 0; k < 8; k++) {
    const a = 0.2 + k * 0.17;
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.45 * scale, 0.45 * scale, 0.8 * scale, 12), brass);
    pin.rotation.z = Math.PI / 2;
    pin.position.set(mountX + fl + 0.2 * scale, Math.cos(a) * (mountR - 2.1 * scale) , Math.sin(a) * (mountR - 2.1 * scale));
    mountGroup.add(pin);
  }
  addPart('mount', mountGroup);

  // sensor stack (sensor plane at x = 0): cover glass, filter, die, package
  const sensorGroup = new THREE.Group();
  const sw = prescription.sensor.height, sh = prescription.sensor.width; // 24 along z, 36 along y
  const dieTex = track(canvasTexture(1024, 1536, (g, w, h) => {
    g.fillStyle = '#1b1f3a'; g.fillRect(0, 0, w, h);
    const cw = 8;
    for (let y = 0; y < h; y += cw) for (let x = 0; x < w; x += cw) {
      const bayer = ((x / cw) % 2) + 2 * ((y / cw) % 2);
      g.fillStyle = bayer === 0 ? '#3b3f6e' : bayer === 3 ? '#2d3a63' : '#34406f';
      g.fillRect(x + 1, y + 1, cw - 2, cw - 2);
    }
    const grd = g.createLinearGradient(0, 0, w, h); grd.addColorStop(0, 'rgba(255,255,255,0.10)'); grd.addColorStop(0.5, 'rgba(255,255,255,0)'); grd.addColorStop(1, 'rgba(120,180,255,0.14)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
  }));
  const die = new THREE.Mesh(new THREE.BoxGeometry(0.5 * scale, sh, sw), track(new THREE.MeshStandardMaterial({ map: dieTex, metalness: 0.5, roughness: 0.35 })));
  die.position.x = 0.25 * scale;
  sensorGroup.add(die);
  const pkg = new THREE.Mesh(new THREE.BoxGeometry(2.4 * scale, sh + 8 * scale, sw + 8 * scale), track(new THREE.MeshStandardMaterial({ color: 0x20262e, metalness: 0.4, roughness: 0.6 })));
  pkg.position.x = 1.7 * scale;
  sensorGroup.add(pkg);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.2 * scale, sh + 5 * scale, sw + 5 * scale), track(new THREE.MeshStandardMaterial({ color: 0x353b44, metalness: 0.7, roughness: 0.4 })));
  frame.position.x = -0.55 * scale;
  // open window in the frame: use a thin ring made from 4 bars
  const bar = (w, h, d, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frame.material); m.position.set(-0.55 * scale, y, z); sensorGroup.add(m); };
  bar(1.2 * scale, 2.5 * scale, sw + 5 * scale, sh / 2 + 1.25 * scale, 0); bar(1.2 * scale, 2.5 * scale, sw + 5 * scale, -sh / 2 - 1.25 * scale, 0);
  bar(1.2 * scale, sh, 2.5 * scale, 0, sw / 2 + 1.25 * scale); bar(1.2 * scale, sh, 2.5 * scale, 0, -sw / 2 - 1.25 * scale);
  const filterMat = track(new THREE.MeshPhysicalMaterial({ color: 0xb8d8ff, transparent: true, opacity: 0.26, roughness: 0.05, metalness: 0, clearcoat: 1, iridescence: 1, iridescenceIOR: 1.6, iridescenceThicknessMinimum: 200, iridescenceThicknessMaximum: 600, side: THREE.DoubleSide, depthWrite: false }));
  const filter1 = new THREE.Mesh(new THREE.BoxGeometry(1.0 * scale, sh + 1 * scale, sw + 1 * scale), filterMat);
  filter1.position.x = -2.2 * scale;
  const filter2 = new THREE.Mesh(new THREE.BoxGeometry(0.6 * scale, sh + 1 * scale, sw + 1 * scale), filterMat);
  filter2.position.x = -4.2 * scale;
  sensorGroup.add(filter1, filter2);
  // camera-body throat between the mount and the sensor package
  const bodyR = mountR * 0.93;
  sensorGroup.add(T(-flange + fl * 0.1, -1.2 * scale, bodyR, bodyR, bodyR - 1.1 * scale, anodised));
  addPart('sensor', sensorGroup);

  // ---- explode offsets (mm along the axis), tracer coordinates stay untouched
  const step = 30 * scale;
  const offsets = { A: -2.7, B: -1.55, stop: -0.5, C: 0.55, D: 1.65, focus: 1.65, mount: 2.9, sensor: 4.6 };
  const offsetOfGroup = (grp) => ({ A: offsets.A, B: offsets.B, S: offsets.stop, C: offsets.C, D: offsets.D, F: offsets.focus, M: offsets.mount, Z: offsets.sensor }[grp]);
  const lensUnit = ['A', 'B', 'stop', 'C', 'D', 'focus'];

  const state = { explode: 0, extension: 0, focusAngle: 0 };
  function apply() {
    for (const id of Object.keys(parts)) {
      const fixed = id === 'mount' || id === 'sensor';
      parts[id].group.position.x = offsets[id] * step * state.explode + (fixed ? 0 : -state.extension);
    }
    spin.rotation.x = state.focusAngle;
  }
  function setExplode(t) { state.explode = t; apply(); }
  function setExtension(ext) { state.extension = ext; apply(); }
  function setFocusAngle(a) { state.focusAngle = a; apply(); }

  // x displacement for ray vertices attached to surface index i (so rays follow the exploded groups)
  const surfGroup = S.map((s) => s.group);
  function displacementForSurface(i, extension, explode) {
    return offsets[({ A: 'A', B: 'B', S: 'stop', C: 'C', D: 'D' })[surfGroup[i]]] * step * explode;
  }
  const sensorDisplacement = (explode) => offsets.sensor * step * explode;

  // anchors for labels (world-ish positions in lens-local coordinates, before explode/extension)
  const rMax = sleeveR * 1.1;
  const anchors = {
    A: new THREE.Vector3((xs[0] + xs[1]) / 2, S[0].semi * 0.9, 0),
    B: new THREE.Vector3((xs[2] + xs[4]) / 2, rBmax * 0.9, 0),
    stop: new THREE.Vector3(sx, -irisOuter, 0),
    C: new THREE.Vector3((xs[6] + xs[8]) / 2, -rCmax * 0.9, 0),
    D: new THREE.Vector3((xs[9] + xs[10]) / 2, S[9].semi * 0.9, 0),
    focus: new THREE.Vector3((focusX0 + focusX1) / 2, -ringR, 0),
    mount: new THREE.Vector3(mountX + fl * 0.5, mountR + 1.2 * scale, 0),
    sensor: new THREE.Vector3(0.5 * scale, -sh / 2, 0),
  };

  // pickable meshes: every mesh knows its part id
  const pickables = [];
  root.traverse((o) => { if (o.isMesh) { let p = o; while (p && !p.userData.partId) p = p.parent; if (p) { o.userData.partId = p.userData.partId; pickables.push(o); } } });
  // enable shadows on opaque meshes
  root.traverse((o) => { if (o.isMesh && !o.material.transparent) { o.castShadow = true; o.receiveShadow = false; } });

  // highlight: raise emissive on the selected part
  const emissiveCache = new Map();
  function setHighlight(id) {
    root.traverse((o) => {
      if (!o.isMesh || !o.material || !('emissive' in o.material)) return;
      if (!emissiveCache.has(o.material)) emissiveCache.set(o.material, o.material.emissive.clone());
    });
    for (const p of pickables) {
      const m = p.material; if (!('emissive' in m)) continue;
      const base = emissiveCache.get(m) ?? new THREE.Color(0);
      if (p.userData.partId === id) { m.emissive.setRGB(0.08, 0.2, 0.38); m.emissiveIntensity = 1; if (m.transparent) m.opacity = Math.min(0.6, (m.userData.baseOpacity ?? m.opacity) * 2.4); }
      else { m.emissive.copy(base); if (m.transparent && m.userData.baseOpacity != null) m.opacity = m.userData.baseOpacity; }
      if (m.transparent && m.userData.baseOpacity == null) m.userData.baseOpacity = m.opacity;
    }
  }

  // ghost the metal shell (used when rays are on but the cutaway is off, so rays stay visible)
  const shellMats = new Set();
  root.traverse((o) => { if (o.isMesh && o.material && o.material.clippingPlanes === clip) shellMats.add(o.material); });
  function setShell(opacity) {
    for (const m of shellMats) {
      const ghost = opacity < 1;
      m.transparent = ghost; m.opacity = opacity; m.depthWrite = !ghost; m.needsUpdate = true;
    }
  }

  function setSection(on) { for (const m of sections) m.visible = on; }

  function dispose() {
    root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    disposables.forEach((d) => d.dispose && d.dispose());
  }

  apply();
  const bounds = { radius: rMax, xMin: xs[0] - 8 * scale, xMax: 6 * scale };
  return { root, parts, offsets, setExplode, setExtension, setFocusAngle, setIris, getIris: () => blades[0].position.y, displacementForSurface, sensorDisplacement, anchors, pickables, setHighlight, setShell, setSection, dispose, step, bounds, state, elementMeshes, lensUnit, apertureRing: apertureRingMesh };
}
