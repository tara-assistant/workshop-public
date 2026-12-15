// model.mjs: the numbers the UI shows, all computed by the ray tracer in optics.mjs (no DOM).
// The page and tests/optics.test.mjs both import this file, which is how the tests prove
// "the UI numbers come from the same tracer".
import {
  buildLens, setFNumber, focusOn, setExtension, scalePrescription, paraxial, minFNumber,
  spotDiagram, objectPointAt, fieldOfView, LAMBDA, aimRay, traceRay, paraxialImageBehindLast,
} from './optics.mjs';
import { NORMAL_50 } from './prescriptions.mjs';

// Three documented prescriptions. Wide and tele are the SAME design scaled in all lengths
// (a scaled copy keeps the angular aberration behaviour); they are not separate optimised designs.
export const PRESCRIPTIONS = Object.freeze({
  wide: scalePrescription(NORMAL_50, 0.7, 'Illustrative Gauss 35 mm f/2.8 (scaled 0.7x)'),
  normal: NORMAL_50,
  tele: scalePrescription(NORMAL_50, 1.7, 'Illustrative Gauss 85 mm f/2.8 (scaled 1.7x)'),
});

export const F_STOPS = [2.8, 4, 5.6, 8, 11, 16];
export const INFINITY_MM = 1e7;

export function makeSystem({ lens = 'normal', fNumber = 2.8, focusMm = INFINITY_MM } = {}) {
  const l = buildLens(PRESCRIPTIONS[lens], { fNumber });
  focusOn(l, focusMm);
  return { key: lens, lens: l };
}

const FOV_CACHE = new Map();

/** Everything the readout panel shows. subjectMm is the distance of the on-axis subject; focus is lens.focusDistance. */
export function readouts(sys, subjectMm) {
  const { lens } = sys;
  const par = paraxial(lens);
  const key = sys.key + ':' + lens.focusDistance.toFixed(1) + ':' + lens.extension.toFixed(3);
  let fov = FOV_CACHE.get(key);
  if (!fov) { fov = fieldOfView(lens, Math.max(lens.focusDistance, 2000)); FOV_CACHE.set(key, fov); }
  const sp = spotDiagram(lens, objectPointAt(lens, subjectMm, 0), { rings: 6, lambdas: [LAMBDA.green] });
  const edge = spotDiagram(lens, objectPointAt(lens, lens.focusDistance > 5e5 ? 1e6 : lens.focusDistance, Math.tan((fov.halfAngleDeg * Math.PI / 180) * 0.7) * (lens.focusDistance > 5e5 ? 1e6 : lens.focusDistance)), { rings: 5, lambdas: [LAMBDA.green] });
  return {
    efl: par.efl,
    fNumber: lens.fNumber,
    entrancePupil: lens.epd,
    stopDiameter: 2 * lens.surfaces.find((s) => s.stop).semi,
    focusDistance: lens.focusDistance,
    extension: lens.extension,
    fovDeg: fov.fullDeg,
    blurRmsUm: sp.rms * 1000,
    blurGeoUm: sp.geo * 1000,
    edgeRmsUm: edge.rms * 1000,
    raysLost: sp.blocked,
    raysTotal: sp.total,
  };
}

export { setFNumber, focusOn, setExtension, minFNumber, aimRay, traceRay, paraxialImageBehindLast, spotDiagram, objectPointAt, LAMBDA };
