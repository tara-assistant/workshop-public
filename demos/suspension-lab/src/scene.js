import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { frame, run, shadows, studio } from './studio.js';
import { MODEL } from './simulation.js';

const COLORS = {
  ground: 0x0b1116,
  road: 0x252f34,
  roadEdge: 0x55666a,
  body: 0x34484b,
  bodyDark: 0x1a282d,
  metal: 0xa5b8b7,
  brightMetal: 0xd0d9d2,
  rubber: 0x171e21,
  spring: 0xb8f36b,
  teal: 0x5ed8ca,
  bump: 0xffae70,
};

const GEOMETRY = {
  tireRadius: 0.37,
  roadWidth: 2.45,
  roadStart: MODEL.bumpStart,
  bumpWidth: MODEL.bumpWidth,
  bumpHeight: MODEL.bumpHeight,
  bumpSegments: 320,
  roadHalfLength: 6.0,
  tireDeflection: MODEL.staticTireDeflection,
  wheelBaseY: 0.37 - MODEL.staticTireDeflection,
  bodyAnchorY: 1.19,
  springOffset: 0.20,
  damperOffset: 0.16,
};

const UP = new THREE.Vector3(0, 1, 0);

function roundedMaterial(color, roughness = 0.42, metalness = 0.22) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness,
    metalness,
    clearcoat: 0.28,
    clearcoatRoughness: 0.4,
  });
}

function cylinderBetween(mesh, start, end) {
  const direction = new THREE.Vector3().subVectors(end, start);
  const length = direction.length();
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(UP, direction.normalize());
  mesh.scale.set(1, length, 1);
}

function roadProfile(x, travel) {
  const position = x + travel - GEOMETRY.roadStart;
  if (position <= 0 || position >= GEOMETRY.bumpWidth) return 0;
  return GEOMETRY.bumpHeight * 0.5 * (1 - Math.cos(2 * Math.PI * position / GEOMETRY.bumpWidth));
}

function makeRoad(scene) {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array((GEOMETRY.bumpSegments + 1) * 2 * 3);
  const indices = [];
  for (let i = 0; i < GEOMETRY.bumpSegments; i += 1) {
    const left = i * 2;
    const right = left + 1;
    indices.push(left, left + 2, right, right, left + 2, right + 2);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);

  for (let i = 0; i <= GEOMETRY.bumpSegments; i += 1) {
    const x = -GEOMETRY.roadHalfLength + 2 * GEOMETRY.roadHalfLength * i / GEOMETRY.bumpSegments;
    const offset = i * 6;
    positions[offset] = x;
    positions[offset + 1] = 0;
    positions[offset + 2] = -GEOMETRY.roadWidth / 2;
    positions[offset + 3] = x;
    positions[offset + 4] = 0;
    positions[offset + 5] = GEOMETRY.roadWidth / 2;
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const road = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color: COLORS.road,
    roughness: 0.91,
    metalness: 0.04,
    side: THREE.DoubleSide,
  }));
  road.receiveShadow = true;
  road.frustumCulled = false;
  scene.add(road);

  const base = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 70),
    new THREE.MeshStandardMaterial({ color: COLORS.ground, roughness: 0.98, metalness: 0.02 }),
  );
  base.rotation.x = -Math.PI / 2;
  base.position.y = -0.34;
  base.receiveShadow = true;
  scene.add(base);

  const edgeMaterial = new THREE.MeshStandardMaterial({ color: COLORS.roadEdge, roughness: 0.68, metalness: 0.25 });
  const edgeGeometry = new THREE.BoxGeometry(GEOMETRY.roadHalfLength * 2, 0.045, 0.035);
  const edges = [-1, 1].map((sign) => {
    const edge = new THREE.Mesh(edgeGeometry, edgeMaterial);
    edge.position.set(0, 0.012, sign * GEOMETRY.roadWidth / 2);
    edge.castShadow = true;
    scene.add(edge);
    return edge;
  });

  const dashGeometry = new THREE.BoxGeometry(0.48, 0.009, 0.026);
  const dashMaterial = new THREE.MeshStandardMaterial({
    color: 0x90a29f,
    roughness: 0.72,
    metalness: 0.12,
    emissive: 0x1c2a29,
    emissiveIntensity: 0.15,
  });
  const dashes = [];
  const dashSpacing = 1.1;
  for (let i = 0; i < 17; i += 1) {
    const dash = new THREE.Mesh(dashGeometry, dashMaterial);
    dash.position.z = 0;
    dash.receiveShadow = true;
    scene.add(dash);
    dashes.push(dash);
  }

  const bumpMarkerGeometry = new THREE.BufferGeometry();
  bumpMarkerGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const bumpMarker = new THREE.Line(bumpMarkerGeometry, new THREE.LineBasicMaterial({
    color: COLORS.bump,
    transparent: true,
    opacity: 0.92,
  }));
  bumpMarker.frustumCulled = false;
  scene.add(bumpMarker);

  function update(travel) {
    for (let i = 0; i <= GEOMETRY.bumpSegments; i += 1) {
      const x = -GEOMETRY.roadHalfLength + 2 * GEOMETRY.roadHalfLength * i / GEOMETRY.bumpSegments;
      const height = roadProfile(x, travel);
      const offset = i * 6;
      positions[offset + 1] = height;
      positions[offset + 4] = height;
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();

    const wrapped = ((travel % dashSpacing) + dashSpacing) % dashSpacing;
    dashes.forEach((dash, index) => {
      const x = index * dashSpacing - wrapped - 8.8;
      dash.position.x = x;
      dash.position.y = roadProfile(x, travel) + 0.008;
    });

    const markerX = GEOMETRY.roadStart + GEOMETRY.bumpWidth * 0.5 - travel;
    const markerY = roadProfile(markerX, travel) + 0.012;
    const markerPositions = bumpMarker.geometry.attributes.position;
    markerPositions.setXYZ(0, markerX, markerY, -GEOMETRY.roadWidth * 0.46);
    markerPositions.setXYZ(1, markerX, markerY, GEOMETRY.roadWidth * 0.46);
    markerPositions.needsUpdate = true;
  }

  update(0);
  return { update, road, edges };
}

function makeSpring() {
  const points = [];
  const turns = 8.5;
  const count = 220;
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    const angle = t * turns * Math.PI * 2;
    const taper = Math.min(1, 8 * t, 8 * (1 - t));
    const radius = 0.055 * Math.max(0.48, taper);
    points.push(new THREE.Vector3(radius * Math.cos(angle), t, radius * Math.sin(angle)));
  }
  const curve = new THREE.CatmullRomCurve3(points);
  const wire = new THREE.Mesh(
    new THREE.TubeGeometry(curve, count, 0.012, 8, false),
    new THREE.MeshStandardMaterial({ color: COLORS.spring, roughness: 0.26, metalness: 0.72, emissive: 0x354c16, emissiveIntensity: 0.22 }),
  );
  wire.castShadow = true;
  return wire;
}

function makeWheel() {
  const wheelAssembly = new THREE.Group();
  const spinGroup = new THREE.Group();
  wheelAssembly.add(spinGroup);

  const tire = new THREE.Mesh(
    new THREE.TorusGeometry(0.30, 0.07, 24, 96),
    new THREE.MeshPhysicalMaterial({ color: COLORS.rubber, roughness: 0.83, metalness: 0.01, clearcoat: 0.05 }),
  );
  tire.castShadow = true;
  tire.receiveShadow = true;
  spinGroup.add(tire);

  const rimFace = new THREE.Mesh(
    new THREE.CylinderGeometry(0.228, 0.228, 0.12, 64, 1),
    new THREE.MeshStandardMaterial({ color: 0x829391, roughness: 0.31, metalness: 0.82 }),
  );
  rimFace.rotation.x = Math.PI / 2;
  rimFace.castShadow = true;
  spinGroup.add(rimFace);

  const rimRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.22, 0.015, 10, 72),
    new THREE.MeshStandardMaterial({ color: COLORS.brightMetal, roughness: 0.23, metalness: 0.9 }),
  );
  rimRing.position.z = 0.066;
  rimRing.castShadow = true;
  spinGroup.add(rimRing);

  const accentRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.257, 0.006, 8, 72),
    new THREE.MeshStandardMaterial({ color: COLORS.teal, roughness: 0.25, metalness: 0.55, emissive: 0x123d39, emissiveIntensity: 0.4 }),
  );
  accentRing.position.z = 0.055;
  spinGroup.add(accentRing);

  const spokeGeometry = new RoundedBoxGeometry(0.29, 0.036, 0.036, 3, 0.012);
  const spokeMaterial = new THREE.MeshStandardMaterial({ color: 0xb9c8c0, roughness: 0.28, metalness: 0.83 });
  for (let i = 0; i < 6; i += 1) {
    const spoke = new THREE.Mesh(spokeGeometry, spokeMaterial);
    const angle = i * Math.PI / 3;
    spoke.position.set(Math.cos(angle) * 0.088, Math.sin(angle) * 0.088, 0.069);
    spoke.rotation.z = angle;
    spoke.castShadow = true;
    spinGroup.add(spoke);
  }

  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.07, 0.15, 32),
    new THREE.MeshStandardMaterial({ color: 0xc9d4ca, roughness: 0.24, metalness: 0.88 }),
  );
  hub.rotation.x = Math.PI / 2;
  hub.position.z = 0.08;
  hub.castShadow = true;
  spinGroup.add(hub);

  const hubCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.035, 0.158, 28),
    new THREE.MeshStandardMaterial({ color: COLORS.spring, roughness: 0.28, metalness: 0.65, emissive: 0x1f3010, emissiveIntensity: 0.3 }),
  );
  hubCap.rotation.x = Math.PI / 2;
  hubCap.position.z = 0.085;
  spinGroup.add(hubCap);

  return { wheelAssembly, spinGroup };
}

function buildSuspension(modelGroup) {
  const spring = makeSpring();
  modelGroup.add(spring);

  const damperBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.047, 0.057, 1, 24, 1),
    new THREE.MeshStandardMaterial({ color: 0x54686a, roughness: 0.35, metalness: 0.72 }),
  );
  const damperRod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.019, 0.019, 1, 20, 1),
    new THREE.MeshStandardMaterial({ color: 0xd5ded7, roughness: 0.19, metalness: 0.92 }),
  );
  damperBody.castShadow = true;
  damperRod.castShadow = true;
  modelGroup.add(damperBody, damperRod);

  const springSeatMaterial = new THREE.MeshStandardMaterial({ color: 0x95aa9e, roughness: 0.3, metalness: 0.78 });
  const springSeats = [new THREE.Mesh(new THREE.TorusGeometry(0.067, 0.012, 8, 28), springSeatMaterial), new THREE.Mesh(new THREE.TorusGeometry(0.067, 0.012, 8, 28), springSeatMaterial)];
  springSeats.forEach((seat) => modelGroup.add(seat));

  const upperMount = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), roundedMaterial(COLORS.brightMetal, 0.28, 0.7));
  const lowerMount = new THREE.Mesh(new THREE.SphereGeometry(0.065, 24, 16), roundedMaterial(COLORS.metal, 0.32, 0.7));
  modelGroup.add(upperMount, lowerMount);

  const knuckle = new THREE.Mesh(
    new RoundedBoxGeometry(0.23, 0.28, 0.24, 4, 0.035),
    roundedMaterial(0x6d8080, 0.38, 0.62),
  );
  modelGroup.add(knuckle);

  return { spring, damperBody, damperRod, springSeats, upperMount, lowerMount, knuckle };
}

function buildChassis(modelGroup) {
  const chassisGroup = new THREE.Group();
  const shell = new THREE.Mesh(
    new RoundedBoxGeometry(2.28, 0.48, 0.88, 7, 0.085),
    new THREE.MeshPhysicalMaterial({ color: COLORS.body, roughness: 0.33, metalness: 0.48, clearcoat: 0.62, clearcoatRoughness: 0.26 }),
  );
  const lowerRail = new THREE.Mesh(
    new RoundedBoxGeometry(1.95, 0.105, 0.92, 5, 0.035),
    roundedMaterial(COLORS.bodyDark, 0.38, 0.56),
  );
  lowerRail.position.set(-0.08, -0.245, 0.01);

  const edgeTrim = new THREE.Mesh(
    new RoundedBoxGeometry(1.72, 0.027, 0.018, 3, 0.008),
    new THREE.MeshStandardMaterial({ color: COLORS.teal, roughness: 0.3, metalness: 0.42, emissive: 0x164540, emissiveIntensity: 0.5 }),
  );
  edgeTrim.position.set(-0.06, -0.14, 0.45);

  const tower = new THREE.Mesh(
    new RoundedBoxGeometry(0.28, 0.36, 0.35, 5, 0.06),
    roundedMaterial(0x536a69, 0.36, 0.65),
  );
  tower.position.set(0.15, -0.34, 0.11);
  const towerCap = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.07, 32), roundedMaterial(COLORS.brightMetal, 0.24, 0.84));
  towerCap.position.set(0.15, -0.55, 0.11);

  const inset = new THREE.Mesh(
    new RoundedBoxGeometry(0.56, 0.14, 0.018, 4, 0.025),
    new THREE.MeshStandardMaterial({ color: 0x172529, roughness: 0.44, metalness: 0.34 }),
  );
  inset.position.set(-0.73, 0.04, 0.45);

  const ventSlats = [];
  const ventMaterial = new THREE.MeshStandardMaterial({ color: 0x6d8381, roughness: 0.4, metalness: 0.72 });
  for (let i = 0; i < 4; i += 1) {
    const slat = new THREE.Mesh(new RoundedBoxGeometry(0.40, 0.012, 0.012, 2, 0.004), ventMaterial);
    slat.position.set(-0.73, 0.075 - i * 0.034, 0.466);
    ventSlats.push(slat);
  }

  chassisGroup.add(shell, lowerRail, edgeTrim, tower, towerCap, inset, ...ventSlats);
  chassisGroup.position.y = 1.57;
  modelGroup.add(chassisGroup);

  const lowerAccent = new THREE.Mesh(
    new RoundedBoxGeometry(0.44, 0.035, 0.93, 3, 0.012),
    new THREE.MeshStandardMaterial({ color: COLORS.spring, roughness: 0.31, metalness: 0.35, emissive: 0x263711, emissiveIntensity: 0.24 }),
  );
  lowerAccent.position.set(0.18, -0.355, 0);
  chassisGroup.add(lowerAccent);

  return { chassisGroup, towerCap };
}

function buildFloorDetails(scene) {
  const plinthMaterial = new THREE.MeshStandardMaterial({ color: 0x121c20, roughness: 0.7, metalness: 0.28 });
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.05, 1.45), plinthMaterial);
  plinth.position.set(0, -0.38, 0);
  plinth.receiveShadow = true;
  scene.add(plinth);

  const guideMaterial = new THREE.MeshStandardMaterial({ color: 0x3b4d50, roughness: 0.42, metalness: 0.62 });
  for (const x of [-2.13, 2.13]) {
    const guide = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 1.34), guideMaterial);
    guide.position.set(x, -0.32, 0);
    guide.castShadow = true;
    scene.add(guide);
  }

  const feetMaterial = new THREE.MeshStandardMaterial({ color: 0x607271, roughness: 0.38, metalness: 0.68 });
  for (const z of [-0.54, 0.54]) {
    for (const x of [-1.7, 1.7]) {
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.12, 16), feetMaterial);
      foot.position.set(x, -0.285, z);
      foot.castShadow = true;
      scene.add(foot);
    }
  }
}

export function createSuspensionScene(canvas, { onFrame = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x101a1e);
  scene.fog = new THREE.Fog(0x101a1e, 12, 28);

  const camera = new THREE.PerspectiveCamera(49, 1, 0.08, 80);
  camera.position.set(1.92, 2.13, 4.18);
  camera.lookAt(0, 0.86, 0);

  const lighting = studio(renderer, scene, {
    size: 4.2,
    centre: [0, 0.78, 0],
    exposure: 1.04,
    surround: 0.34,
    filmic: true,
    keyColour: 0xfff2dd,
    rimColour: 0x78dcd0,
  });
  const fill = new THREE.HemisphereLight(0x9bbec4, 0x172126, 0.3);
  scene.add(fill);

  const modelGroup = new THREE.Group();
  scene.add(modelGroup);
  const { wheelAssembly, spinGroup } = makeWheel();
  wheelAssembly.position.set(0, GEOMETRY.wheelBaseY, 0.12);
  modelGroup.add(wheelAssembly);
  const suspension = buildSuspension(modelGroup);
  const { chassisGroup } = buildChassis(modelGroup);
  buildFloorDetails(scene);
  const road = makeRoad(scene);

  shadows(modelGroup);
  shadows(road.road);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.83, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enablePan = false;
  controls.minDistance = 3.45;
  controls.maxDistance = 7.5;
  controls.minPolarAngle = 0.72;
  controls.maxPolarAngle = 1.58;
  controls.rotateSpeed = 0.64;
  controls.zoomSpeed = 0.78;

  const scratch = {
    springTop: new THREE.Vector3(),
    springBottom: new THREE.Vector3(),
    shockTop: new THREE.Vector3(),
    shockBottom: new THREE.Vector3(),
    shockSplit: new THREE.Vector3(),
    springAxis: new THREE.Vector3(),
  };

  let lastRoadTravel = Number.NaN;

  function update({ body = 0, wheel = 0, roadTravel = 0, wheelRotation = 0 } = {}) {
    const wheelY = GEOMETRY.wheelBaseY + wheel;
    wheelAssembly.position.y = wheelY;
    spinGroup.rotation.z = wheelRotation;
    const chassisY = 1.57 + body;
    const bodyShift = body;
    scratch.springTop.set(0.08, GEOMETRY.bodyAnchorY + bodyShift, 0.20);
    scratch.springBottom.set(0.02, wheelY + GEOMETRY.springOffset, 0.20);
    scratch.springAxis.subVectors(scratch.springTop, scratch.springBottom);
    const springLength = scratch.springAxis.length();
    suspension.spring.position.copy(scratch.springBottom);
    suspension.spring.quaternion.setFromUnitVectors(UP, scratch.springAxis.normalize());
    suspension.spring.scale.set(1, springLength, 1);
    suspension.springSeats[0].position.copy(scratch.springBottom);
    suspension.springSeats[1].position.copy(scratch.springTop);
    suspension.springSeats.forEach((seat) => seat.quaternion.copy(suspension.spring.quaternion));
    suspension.upperMount.position.copy(scratch.springTop);
    suspension.lowerMount.position.copy(scratch.springBottom);

    scratch.shockTop.set(0.31, 1.12 + bodyShift, 0.22);
    scratch.shockBottom.set(0.20, wheelY + GEOMETRY.damperOffset, 0.22);
    scratch.shockSplit.copy(scratch.shockBottom).lerp(scratch.shockTop, 0.56);
    cylinderBetween(suspension.damperBody, scratch.shockBottom, scratch.shockSplit);
    cylinderBetween(suspension.damperRod, scratch.shockSplit, scratch.shockTop);
    suspension.knuckle.position.set(0.02, wheelY + 0.02, 0.12);
    suspension.knuckle.rotation.z = 0.04 * (wheel - body);

    chassisGroup.position.y = chassisY;
    if (roadTravel !== lastRoadTravel) {
      road.update(roadTravel);
      lastRoadTravel = roadTravel;
    }
  }

  update();

  let disposed = false;
  const stopLoop = run(renderer, camera, (_seconds, delta) => {
    controls.update();
    onFrame(delta);
    renderer.render(scene, camera);
  }, (width, height) => {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const target = frame(camera, modelGroup, { direction: [0.43, 0.28, 1], margin: 1.12 });
    controls.target.copy(target);
    controls.update();
  });

  return {
    update,
    controls,
    renderer,
    camera,
    dispose() {
      if (disposed) return;
      disposed = true;
      stopLoop();
      controls.dispose();
      lighting.dispose();
      renderer.dispose();
    },
    getGeometry() {
      return GEOMETRY;
    },
  };
}
