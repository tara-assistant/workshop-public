// rays.js: draws the ray tracer's output in 3D. Rays are real traced polylines (src/optics.mjs); this file only
// converts them to GPU line segments, bridges the exploded gaps and animates light pulses along them.
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { aimRay, traceRay, objectPointAt, LAMBDA } from '../src/optics.mjs';

const COLORS = {
  red: new THREE.Color(1.0, 0.28, 0.22),
  green: new THREE.Color(0.35, 1.0, 0.5),
  blue: new THREE.Color(0.4, 0.6, 1.0),
};
// 3D rays are traced at the green design wavelength and coloured by field point; the red/green/blue difference is a few microns, so it is shown where it can be seen: in the sensor spot diagrams.
const LAM = [['green', LAMBDA.green]];
const BUNDLE_COLOR = { 'on-axis': new THREE.Color(1.0, 0.6, 0.14), 'off-axis': new THREE.Color(0.22, 0.7, 1.0) };

/** pupil sampling for the 3D bundle: meridional fan plus a few skew rays */
function bundlePupil() {
  const out = [];
  for (let i = -4; i <= 4; i++) out.push([i / 4 * 0.98, 0]);
  out.push([0, 0.98], [0, -0.98], [0, 0.5], [0, -0.5]);
  return out;
}

export class RayLayer {
  constructor({ scale = 1, resolution }) {
    this.scale = scale;
    this.group = new THREE.Group();
    this.rays = []; // { verts:[Vector3], gids:[int], color, alive, dim, phase, speed }
    this.explode = 0;
    this.material = new LineMaterial({
      color: 0xffffff, linewidth: 1.2, vertexColors: true, transparent: true, opacity: 0.62,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, depthWrite: false, worldUnits: false, alphaToCoverage: false,
    });
    if (resolution) this.material.resolution.copy(resolution);
    this.lines = null;
    this.pulses = null;
    this.pulseMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      uniforms: { uScale: { value: 1 } },
      vertexShader: 'attribute vec3 color; attribute float size; varying vec3 vC; uniform float uScale; void main(){ vC=color; vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=size*uScale*(260.0/-mv.z); gl_Position=projectionMatrix*mv; }',
      fragmentShader: 'varying vec3 vC; void main(){ vec2 d=gl_PointCoord-0.5; float r=length(d)*2.0; if(r>1.0) discard; float a=pow(1.0-r,1.6); gl_FragColor=vec4(vC*(0.7+0.9*a),a); }',
    });
    this.animate = true;
    this.visible = true;
    this.time = 0;
  }

  setResolution(v2) { this.material.resolution.copy(v2); }
  setPulseScale(s) { this.pulseMat.uniforms.uScale.value = s; }

  /**
   * Trace and store the rays.
   * bundles: [{ objectPoint, intensity, label }]  lens: tracer lens at its current focus extension (lens-local coordinates).
   */
  trace(lens, bundles, { xStart, beyond = 9 }) {
    this.rays = [];
    const stop = lens.surfaces.find((s) => s.stop);
    const sensorX = lens.sensorX;
    const nS = lens.surfaces.length;
    for (const b of bundles) {
      for (const [lname, lam] of LAM) {
        for (const [u, v] of bundlePupil()) {
          const ray = aimRay(lens, b.objectPoint, u * stop.semi * 0.998, v * stop.semi * 0.998, lam);
          if (!ray) continue;
          const r = traceRay(lens, ray, { lambda: lam });
          const pts = r.points;
          // trim the start: the long straight run from the subject is cut at xStart
          const first = pts[0], second = pts[1];
          const t0 = (xStart - first[0]) / (second[0] - first[0]);
          const start = [first[0] + t0 * (second[0] - first[0]), first[1] + t0 * (second[1] - first[1]), first[2] + t0 * (second[2] - first[2])];
          const verts = [new THREE.Vector3(...start)];
          const gids = [0];
          for (let i = 1; i < pts.length; i++) {
            verts.push(new THREE.Vector3(pts[i][0], pts[i][1], pts[i][2]));
            // vertex i (1-based) is the hit on surface i-1; the final sensor vertex belongs to the sensor group
            gids.push(r.alive && i === pts.length - 1 ? nS : Math.min(i - 1, nS - 1));
          }
          if (r.alive && beyond > 0) {
            const d = r.endDir;
            const last = pts[pts.length - 1];
            verts.push(new THREE.Vector3(last[0] + d[0] * beyond, last[1] + d[1] * beyond, last[2] + d[2] * beyond));
            gids.push(nS);
          }
          this.rays.push({
            verts, gids, color: BUNDLE_COLOR[b.label] ?? COLORS[lname], alive: r.alive, reason: r.reason ?? null, beyondIndex: r.alive && beyond > 0 ? verts.length - 1 : -1,
            intensity: b.intensity, phase: Math.random(), bundle: b.label,
          });
        }
      }
    }
    this.lastLens = lens;
    this._rebuild();
  }

  _displaced(model, explode) {
    // returns per-ray arrays of Vector3 displaced by group offsets
    return this.rays.map((r) => r.verts.map((p, k) => {
      const gid = r.gids[k];
      const dx = gid >= model.surfCount ? model.sensorDisplacement(explode) : model.displacementForSurface(gid, 0, explode);
      return new THREE.Vector3(p.x + dx, p.y, p.z);
    }));
  }

  _rebuild() {
    if (this.lines) { this.group.remove(this.lines); this.lines.geometry.dispose(); }
    if (this.pulses) { this.group.remove(this.pulses); this.pulses.geometry.dispose(); }
    let nSeg = 0;
    for (const r of this.rays) nSeg += r.verts.length - 1;
    const pos = new Float32Array(nSeg * 6), col = new Float32Array(nSeg * 6);
    let o = 0;
    for (const r of this.rays) {
      for (let k = 0; k < r.verts.length - 1; k++) {
        const fade = r.alive ? 1 : 0.55;
        const beyond = k === r.verts.length - 2 && r.beyondIndex >= 0 ? 0.28 : 1;
        // fade in along the first segment (the cut subject run) and keep dead rays dimmer
        const startFade = k === 0 ? 0.0 : 1;
        const c0 = r.color, a = r.intensity * fade * beyond;
        const c1a = (k === 0 ? 1 : 1) * a;
        col.set([c0.r * startFade * a, c0.g * startFade * a, c0.b * startFade * a, c0.r * c1a, c0.g * c1a, c0.b * c1a], o);
        o += 6;
      }
    }
    const g = new LineSegmentsGeometry();
    g.setPositions(pos);
    g.setColors(col);
    this.lines = new LineSegments2(g, this.material);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 10;
    this.group.add(this.lines);
    this.nSeg = nSeg;
    // pulses: one point per ray
    const n = this.rays.length;
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const pc = new Float32Array(n * 3), ps = new Float32Array(n);
    this.rays.forEach((r, i) => { pc.set([r.color.r, r.color.g, r.color.b], i * 3); ps[i] = r.alive ? 3.2 : 1.8; });
    pg.setAttribute('color', new THREE.BufferAttribute(pc, 3));
    pg.setAttribute('size', new THREE.BufferAttribute(ps, 1));
    this.pulses = new THREE.Points(pg, this.pulseMat);
    this.pulses.frustumCulled = false;
    this.pulses.renderOrder = 11;
    this.group.add(this.pulses);
    this.model = null;
    this.dirtyPositions = true;
  }

  /** Update line positions for the model's explode state (bridges the gaps between groups). */
  updatePositions(model, explode) {
    if (!this.lines) return;
    model.surfCount = this.lastLens.surfaces.length;
    this.model = model; this.explode = explode;
    const arr = this.lines.geometry.attributes.instanceStart.data.array;
    const disp = this._displaced(model, explode);
    this.disp = disp;
    this.cum = disp.map((vs) => { const c = [0]; for (let k = 1; k < vs.length; k++) c.push(c[k - 1] + vs[k].distanceTo(vs[k - 1])); return c; });
    let o = 0;
    for (let i = 0; i < disp.length; i++) {
      const vs = disp[i];
      for (let k = 0; k < vs.length - 1; k++) {
        arr[o++] = vs[k].x; arr[o++] = vs[k].y; arr[o++] = vs[k].z;
        arr[o++] = vs[k + 1].x; arr[o++] = vs[k + 1].y; arr[o++] = vs[k + 1].z;
      }
    }
    this.lines.geometry.attributes.instanceStart.data.needsUpdate = true;
    this.lines.geometry.computeBoundingSphere();
    this.dirtyPositions = false;
  }

  update(dt) {
    if (!this.pulses || !this.disp) return;
    this.time += dt;
    const pos = this.pulses.geometry.attributes.position;
    const speed = 95 * this.scale; // mm per second along the path
    for (let i = 0; i < this.rays.length; i++) {
      const r = this.rays[i], vs = this.disp[i], cum = this.cum[i];
      const total = cum[cum.length - 1];
      if (!this.animate) { pos.setXYZ(i, 0, 0, 0); continue; }
      const travelEnd = r.alive && r.beyondIndex > 0 ? cum[r.beyondIndex - 1] : total; // pulses stop at the sensor
      const cycle = travelEnd / speed + 0.6;
      let s = ((this.time / cycle) + r.phase) % 1;
      let d = s * cycle * speed;
      if (d > travelEnd) { pos.setXYZ(i, 0, 1e6, 0); continue; }
      let k = 1;
      while (k < cum.length - 1 && cum[k] < d) k++;
      const t = (d - cum[k - 1]) / Math.max(1e-6, cum[k] - cum[k - 1]);
      pos.setXYZ(i, vs[k - 1].x + (vs[k].x - vs[k - 1].x) * t, vs[k - 1].y + (vs[k].y - vs[k - 1].y) * t, vs[k - 1].z + (vs[k].z - vs[k - 1].z) * t);
    }
    pos.needsUpdate = true;
  }

  setVisible(v) { this.group.visible = v; }

  dispose() {
    if (this.lines) this.lines.geometry.dispose();
    if (this.pulses) this.pulses.geometry.dispose();
    this.material.dispose(); this.pulseMat.dispose();
  }
}

/** Build the two object points for the bundles (on-axis and off-axis at `fieldDeg`). */
export function makeBundles(lens, subjectMm, fieldDeg) {
  const th = (fieldDeg * Math.PI) / 180;
  return [
    { objectPoint: objectPointAt(lens, subjectMm, 0), intensity: 0.85, label: 'on-axis' },
    { objectPoint: objectPointAt(lens, subjectMm, Math.tan(th) * subjectMm), intensity: 0.6, label: 'off-axis' },
  ];
}
