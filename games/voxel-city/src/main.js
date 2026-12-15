import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { canPlace, createCity, ERAS, getCityStats, GRID_X, GRID_Z, LOT_SIZE, placePrefab, PREFABS, ROAD_X, ROAD_Z } from './city-model.mjs';

const $ = id => document.getElementById(id);
const ui = {
  canvas: $('world'), status: $('statusText'), liveDot: $('liveDot'), phaseNumber: $('phaseNumber'), phaseTitle: $('phaseTitle'),
  phaseCaption: $('phaseCaption'), progress: $('progressBar'), progressText: $('progressText'), clock: $('buildClock'),
  blockCount: $('blockCount'), buildingCount: $('buildingCount'), residents: $('residentCount'),
  intro: $('introCard'), start: $('startButton'), restart: $('restartButton'),
  history: $('historyPanel'), year: $('historyYear'), historyName: $('historyName'), historyCaption: $('historyCaption'),
  slider: $('timelineSlider'), timelineFill: $('timelineFill'), speed: $('speedButton'), eraStops: $('eraStops'),
  blueprint: $('blueprintPanel'), blueprintGrid: $('blueprintGrid'), closeBlueprint: $('closeBlueprint'),
  inspect: $('inspectCard'), closeInspect: $('closeInspect'), inspectDistrict: $('inspectDistrict'), inspectName: $('inspectName'),
  inspectDescription: $('inspectDescription'), inspectBlocks: $('inspectBlocks'), inspectHeight: $('inspectHeight'), inspectLife: $('inspectLife'),
  pause: $('pauseButton'), pauseGlyph: $('pauseGlyph'), pauseLabel: $('pauseLabel'), sequence: $('sequenceControls'),
  worldControls: $('worldControls'), queueNote: $('queueNote'), toolHint: $('toolHint'), toast: $('toast'), loading: $('loadingCard')
};
const PALETTE = {
  concrete: [0x30384e, 0.84, 0.28, 0x080d20, 0.11], stone: [0x3b4663, 0.72, 0.34, 0x10152d, 0.14],
  cream: [0xc9c8d9, 0.68, 0.12, 0x242340, 0.08], sand: [0x69627d, 0.78, 0.22, 0x17132a, 0.08],
  brick: [0x663d58, 0.82, 0.2, 0x250b27, 0.12], rust: [0x8f4c5b, 0.74, 0.3, 0x310d24, 0.14],
  copper: [0xd58f74, 0.48, 0.44, 0x4a1b38, 0.16], teal: [0x48c6d1, 0.34, 0.46, 0x087989, 0.72],
  jade: [0x52b988, 0.56, 0.2, 0x0a402d, 0.24], glass: [0x315a8c, 0.22, 0.42, 0x103e8e, 0.62],
  glassBright: [0x70d8ed, 0.18, 0.3, 0x12b6db, 1.2], window: [0xffcf82, 0.26, 0.1, 0xff9b3f, 1.35],
  roof: [0x202842, 0.76, 0.32, 0x090d22, 0.14], terracotta: [0x61405a, 0.76, 0.28, 0x260b2c, 0.12],
  metal: [0x7186a6, 0.36, 0.72, 0x101d35, 0.2], steel: [0x587ba1, 0.34, 0.78, 0x102747, 0.24],
  leaf: [0x377d71, 0.82, 0.06, 0x06291f, 0.12], leafLight: [0x9de59a, 0.67, 0.05, 0x2b742c, 0.42],
  trunk: [0x55475b, 0.86, 0.16, 0x170d22, 0.08], wood: [0x78516a, 0.76, 0.22, 0x28102d, 0.12],
  light: [0x9cecff, 0.22, 0.08, 0x32d9ff, 2.15], solar: [0x315f95, 0.24, 0.58, 0x113b84, 0.36], blue: [0x456baa, 0.38, 0.44, 0x162f74, 0.3],
  red: [0xc45171, 0.66, 0.16, 0x4b102b, 0.12], white: [0xd7e7f4, 0.6, 0.1, 0x293e66, 0.1], soil: [0x453a56, 0.94, 0, 0x120b1d, 0.04]
};
const MATERIAL_DESCRIPTIONS = {
  cottage: 'A first-generation voxel dwelling anchored to the city’s outer ring.', boathouse: 'An early skyport residence above the planetary void.',
  inn: 'A warm beacon for travelers arriving from the star lanes.', rowhouse: 'A compact home built close to its neighbors.',
  market: 'A local exchange made for the daily movement of goods.', warehouse: 'Salt, timber, and cargo came through these tall doors.',
  maritimeRow: 'A merchant’s home on the old shore road.', foundry: 'The industrial age cast its weight in brick and iron.',
  mill: 'A powerworks beside the city’s first transit spine.', workerBlock: 'Dense housing built near the places that made the city.',
  waterTower: 'A high-altitude energy relay from the industrial era.', railStation: 'The transit spine connected the floating districts.',
  apartment: 'A vertical home with a view of the changing skyline.', office: 'A modern address for the city’s growing institutions.',
  tower: 'A beacon in the vertical city.', hotel: 'A high-rise landing place for visitors.',
  civic: 'The city’s shared hall, visible from the main streets.', library: 'A public room for stories, study and shelter.',
  greenTower: 'A high-rise that returned part of its roof to the canopy.', solarTower: 'A tower that harvests light from its own roof.',
  cultureHouse: 'A civic stage for the neighborhoods around it.', park: 'A pocket of shade and public ground among city blocks.',
  lighthouse: 'The first beacon still guides ships through the star lanes.', tree: 'A canopy planted along the city’s long streets.',
  streetlamp: 'A warm point of light on the walk home.', dockCrane: 'A working crane grew the harbor trade.', pier: 'A wooden pier reaches past the old shoreline.',
  ship: 'One of the vessels that brought the port to life.', roofGarden: 'A living garden retrofitted onto an older roof.',
  solarRoof: 'A rooftop transformed to collect the sun.', elevatedGarden: 'A planted bridge reconnects the neighborhoods above the traffic.'
};
const SEED = 'MILLWATER/07';
const BUILD_STEP_MS = 58;
const SPEED_STEPS = [1, 2, 4];
const BUILDING_SET = new Set(['cottage','boathouse','inn','rowhouse','market','warehouse','maritimeRow','foundry','mill','workerBlock','waterTower','railStation','apartment','office','tower','hotel','civic','library','greenTower','solarTower','cultureHouse','park']);
let renderer, scene, camera, controls, raycaster, pointer, groundPicker, sky;
let city, originalCity, batches = new Map(), buildQueue = [], builtIds = new Set(), plotOutlines = new Map();
let runState = 'ready', paused = false, buildIndex = 0, currentEra = 0, speedIndex = 0, startedAt = 0, elapsedBeforePause = 0;
let selectedPrefab = 'rowhouse', buildMode = false, featureSerial = 0, toastTimer, infrastructureReady = false, pointerGesture = null;
let cityLight, railGroup, infrastructureGroup, cameraIntro, starField, starMaterial, scratchMatrix = new THREE.Matrix4(), initialCameraDistance = 380, cameraAdjusted = false;

function makeMaterial(key) {
  const [color, roughness, metalness, emissive, emissiveIntensity] = PALETTE[key] || PALETTE.concrete;
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity });
}
function makePlane(width, depth, material, x = 0, y = 0, z = 0, parent = scene) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), material);
  mesh.rotation.x = -Math.PI / 2; mesh.position.set(x, y, z); mesh.receiveShadow = true; parent.add(mesh);
  return mesh;
}
function addSky() {
  const geometry = new THREE.SphereGeometry(1100, 48, 32);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { uTime: { value: 0 } },
    vertexShader: `varying vec3 vSky; void main(){vSky=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `varying vec3 vSky; uniform float uTime;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),u.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),u.x),u.y);}
      float fbm(vec2 p){float v=0.0,a=0.5;for(int i=0;i<4;i++){v+=a*noise(p);p=p*2.03+vec2(17.17,-9.21);a*=0.5;}return v;}
      void main(){vec3 d=normalize(vSky);float lon=atan(d.z,d.x),lat=asin(clamp(d.y,-1.0,1.0));
        vec2 uv=vec2(lon*1.35,lat*2.1);float warp=fbm(uv*2.1+vec2(uTime*0.002,-uTime*0.001));
        vec2 flow=uv*4.0+vec2(warp*1.7,-warp*1.2);float broad=fbm(flow);float detail=fbm(flow*2.4+vec2(7.3,-4.2));
        float density=broad*0.68+detail*0.32;float center=0.10+0.12*sin(lon*1.7+lat*1.4);
        float band=exp(-pow((lat-center)/0.52,2.0));float haze=smoothstep(0.38,0.68,density)*band;
        float nebula=smoothstep(0.49,0.77,density)*band;float hue=0.5+0.5*sin(lon*1.4+lat*2.6+density*2.0);
        vec3 color=mix(vec3(0.003,0.005,0.018),vec3(0.014,0.022,0.066),0.28+0.34*(1.0-abs(lat)));
        vec3 nebulaColor=mix(vec3(0.18,0.035,0.42),vec3(0.035,0.19,0.52),hue);
        nebulaColor=mix(nebulaColor,vec3(0.025,0.38,0.42),smoothstep(0.58,0.92,detail)*0.42);
        color+=nebulaColor*(haze*0.24+nebula*0.72);
        color+=mix(vec3(0.10,0.025,0.26),vec3(0.28,0.07,0.36),hue)*exp(-pow((lat-center)/0.18,2.0))*smoothstep(0.56,0.82,density)*0.36;
        gl_FragColor=vec4(color,1.0);}`
  });
  sky = new THREE.Mesh(geometry, material); sky.frustumCulled = false; scene.add(sky); sky.position.copy(camera.position);
}
function addStarfield() {
  const count = 2600, positions = new Float32Array(count * 3), colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count), phases = new Float32Array(count);
  let state = 90713;
  const random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
  for (let i = 0; i < count; i++) {
    const y = random() * 2 - 1, angle = random() * Math.PI * 2, radius = Math.sqrt(1 - y * y) * 1000;
    positions[i * 3] = Math.cos(angle) * radius; positions[i * 3 + 1] = y * 1000; positions[i * 3 + 2] = Math.sin(angle) * radius;
    const hue = random() < 0.14 ? 0.11 : random() < 0.55 ? 0.59 : 0.72;
    const color = new THREE.Color().setHSL(hue, 0.14 + random() * 0.35, 0.62 + random() * 0.34);
    colors.set([color.r, color.g, color.b], i * 3);
    sizes[i] = random() < 0.035 ? 2.25 : random() < 0.24 ? 1.45 : 0.78;
    phases[i] = random() * Math.PI * 2;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  starMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `attribute float aSize;attribute float aPhase;attribute vec3 color;uniform float uTime;varying vec3 vColor;varying float vTwinkle;
      void main(){vColor=color;vTwinkle=0.5+0.5*sin(uTime*0.9+aPhase);vec4 view=modelViewMatrix*vec4(position,1.0);gl_Position=projectionMatrix*view;gl_PointSize=aSize*(0.78+0.22*vTwinkle);}`,
    fragmentShader: `varying vec3 vColor;varying float vTwinkle;void main(){float r=length(gl_PointCoord-vec2(0.5));float core=1.0-smoothstep(0.08,0.5,r);gl_FragColor=vec4(vColor*(1.0+vTwinkle*0.35),core*(0.55+vTwinkle*0.35));}`
  });
  starField = new THREE.Points(geometry, starMaterial); starField.frustumCulled = false;
  starField.position.copy(camera.position); scene.add(starField);
}
function makeCamera() {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  camera = new THREE.PerspectiveCamera(39, aspect, 0.15, 1800);
  // Before the first Enter, look into the galaxy; the floating city is framed on launch.
  camera.position.set(15, 117, 336); camera.lookAt(0, 5, 0);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 5, 0); controls.enableDamping = true; controls.dampingFactor = 0.075;
  controls.minDistance = 68; controls.maxDistance = 1600; controls.minPolarAngle = 0.12; controls.maxPolarAngle = THREE.MathUtils.degToRad(168);
  controls.screenSpacePanning = false; controls.update();
  controls.addEventListener('start', () => { cameraAdjusted = true; cameraIntro = null; });
  controls.addEventListener('change', () => { if (sky) sky.position.copy(camera.position); if (starField) starField.position.copy(camera.position); });
}
function fitCityView() {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  const target = new THREE.Vector3(0, 5, 0);
  const elevation = THREE.MathUtils.degToRad(aspect >= 1 ? 18 : 56);
  const azimuth = aspect >= 1 ? THREE.MathUtils.degToRad(14) : THREE.MathUtils.degToRad(76);
  const halfFov = THREE.MathUtils.degToRad(camera.fov) / 2;
  const spanX = GRID_X * 12, spanZ = GRID_Z * 12, buildingHeight = 78;
  const horizontalSpan = Math.abs(Math.cos(azimuth)) * spanX + Math.abs(Math.sin(azimuth)) * spanZ;
  const verticalSpan = Math.sin(elevation) * (Math.abs(Math.sin(azimuth)) * spanX + Math.abs(Math.cos(azimuth)) * spanZ) + Math.cos(elevation) * buildingHeight;
  initialCameraDistance = Math.max(verticalSpan / (2 * Math.tan(halfFov)), horizontalSpan / (2 * Math.tan(halfFov) * aspect)) * 1.12;
  if (scene?.fog) { scene.fog.near = initialCameraDistance * 1.15; scene.fog.far = initialCameraDistance * 2.5; }
  const horizontal = initialCameraDistance * Math.cos(elevation);
  camera.position.set(target.x + horizontal * Math.sin(azimuth), target.y + initialCameraDistance * Math.sin(elevation), target.z + horizontal * Math.cos(azimuth));
  camera.lookAt(target); camera.updateProjectionMatrix();
  controls.target.copy(target); controls.update(); cameraAdjusted = false;
}
function beginCameraIntro() {
  const offset = camera.position.clone().sub(controls.target);
  cameraIntro = {
    startedAt: performance.now(), duration: 6200, radius: offset.length(),
    elevation: Math.asin(offset.y / offset.length()), azimuth: Math.atan2(offset.x, offset.z),
    target: controls.target.clone()
  };
}
function updateCameraIntro(now) {
  if (!cameraIntro) return;
  const progress = THREE.MathUtils.clamp((now - cameraIntro.startedAt) / cameraIntro.duration, 0, 1);
  const { radius, elevation, target, azimuth } = cameraIntro;
  const turn = THREE.MathUtils.degToRad(5) * Math.sin(Math.PI * progress);
  const horizontal = radius * Math.cos(elevation), angle = azimuth + turn;
  camera.position.set(target.x + horizontal * Math.sin(angle), target.y + radius * Math.sin(elevation), target.z + horizontal * Math.cos(angle));
  camera.lookAt(target);
  if (progress >= 1) cameraIntro = null;
}
function initRenderer() {
  renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.55));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  scene = new THREE.Scene(); scene.background = new THREE.Color(0x050611); scene.fog = new THREE.Fog(0x0a0b20, 430, 1060);
  makeCamera(); addSky(); addStarfield();
  scene.add(new THREE.HemisphereLight(0x7888da, 0x111327, 1.12));
  const sun = new THREE.DirectionalLight(0xc3b7ff, 2.05);
  sun.position.set(-175, 120, 165); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -250; sun.shadow.camera.right = 250; sun.shadow.camera.top = 220; sun.shadow.camera.bottom = -220;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 820; sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.025; scene.add(sun);
  const fill = new THREE.DirectionalLight(0x62c9ff, 0.92); fill.position.set(205, 115, -180); scene.add(fill);
  const overheadFill = new THREE.DirectionalLight(0xb3cfff, 0.38); overheadFill.position.set(0, 220, 12); scene.add(overheadFill);
  cityLight = new THREE.PointLight(0x71cfff, 280, 160, 2); cityLight.position.set(160, 30, -16); scene.add(cityLight);
  raycaster = new THREE.Raycaster(); pointer = new THREE.Vector2();
  groundPicker = new THREE.Mesh(new THREE.PlaneGeometry(366, 224), new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }));
  groundPicker.material.transparent = true; groundPicker.material.opacity = 0; groundPicker.material.depthWrite = false;
  groundPicker.rotation.x = -Math.PI / 2; groundPicker.position.y = 0.04; groundPicker.visible = true; scene.add(groundPicker);
}
function makeInstancedPaletteBatches() {
  const totals = Object.fromEntries(Object.keys(PALETTE).map(key => [key, 0]));
  for (const feature of originalCity.features) for (const voxel of feature.voxels) totals[voxel.material] = (totals[voxel.material] || 0) + 1;
  for (const [key] of Object.entries(PALETTE)) {
    const capacity = Math.max(128, (totals[key] || 0) + 2400);
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.92, 0.92, 0.92), makeMaterial(key), capacity);
    // Keep picking bounds valid while the instanced city grows or is scrubbed.
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 20, 0), 260);
    mesh.count = 0; mesh.castShadow = !['light', 'glassBright', 'solar'].includes(key); mesh.receiveShadow = true;
    mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.userData.featureIds = [];
    scene.add(mesh); batches.set(key, { mesh, capacity, count: 0 });
  }
}
function addPlotOutlines() {
  for (const lot of city.lots.filter(entry => entry.buildSite)) {
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(lot.size - 0.55, lot.size - 0.55), new THREE.MeshBasicMaterial({ color: 0x5bdff7, transparent: true, opacity: 0.17, depthWrite: false, side: THREE.DoubleSide }));
    fill.rotation.x = -Math.PI / 2; fill.position.set(lot.x + lot.size / 2, 0.09, lot.z + lot.size / 2); fill.visible = false; scene.add(fill);
    const corners = [
      new THREE.Vector3(lot.x + 0.25, 0.10, lot.z + 0.25), new THREE.Vector3(lot.x + lot.size - 0.25, 0.10, lot.z + 0.25),
      new THREE.Vector3(lot.x + lot.size - 0.25, 0.10, lot.z + lot.size - 0.25), new THREE.Vector3(lot.x + 0.25, 0.10, lot.z + lot.size - 0.25)
    ];
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([...corners, corners[0]]), new THREE.LineBasicMaterial({ color: 0xc8ef7a, transparent: true, opacity: 0.82 }));
    line.visible = false; scene.add(line); plotOutlines.set(lot.id, { fill, line });
  }
}
function setPlotsVisible(visible) {
  for (const lot of city.lots) {
    const outline = plotOutlines.get(lot.id); if (!outline) continue;
    const available = lot.buildSite && lot.reserved && !lot.featureId;
    outline.fill.visible = Boolean(visible && available); outline.line.visible = Boolean(visible && available);
  }
}
function makeBoxInstances(parent, entries, materialKey, geometry = new THREE.BoxGeometry(1, 1, 1)) {
  const mesh = new THREE.InstancedMesh(geometry, makeMaterial(materialKey), Math.max(1, entries.length));
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
  entries.forEach((entry, index) => {
    scratchMatrix.compose(new THREE.Vector3(entry.x, entry.y, entry.z), new THREE.Quaternion(), new THREE.Vector3(entry.sx, entry.sy, entry.sz));
    mesh.setMatrixAt(index, scratchMatrix);
  });
  mesh.instanceMatrix.needsUpdate = true; parent.add(mesh); return mesh;
}
function addFloatingPlatform(surfaceMaterial) {
  const deckGeometry = new RoundedBoxGeometry(368, 36, 224, 2, 18);
  deckGeometry.scale(1, 1.9 / 36, 1);
  const deck = new THREE.Mesh(deckGeometry, surfaceMaterial);
  deck.position.set(0, -1.0, 0); deck.receiveShadow = true; infrastructureGroup.add(deck);
  let state = 501239;
  const random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
  const blocks = [], shades = [];
  for (let ix = -22; ix <= 22; ix++) for (let iz = -13; iz <= 13; iz++) {
    const x = ix * 8.05, z = iz * 8.05, edge = Math.max(Math.abs(x / 184), Math.abs(z / 112));
    const cornerX = Math.max(0, Math.abs(x) - 166), cornerZ = Math.max(0, Math.abs(z) - 94);
    const jagged = (random() - 0.5) * 0.075;
    if (edge + jagged > 1.015 || (cornerX > 0 && cornerZ > 0 && Math.hypot(cornerX, cornerZ) > 18 + random() * 1.5)) continue;
    const depth = 4.2 + Math.pow(Math.max(0, 1 - edge), 0.88) * 27 + (random() - 0.5) * 4.6;
    blocks.push({ x, y: -1.92 - depth / 2, z, sx: 7.7 * (0.88 + random() * 0.1), sy: depth, sz: 7.7 * (0.88 + random() * 0.1) });
    const hue = random() < 0.2 ? 0.74 : random() < 0.52 ? 0.62 : 0.66;
    shades.push(new THREE.Color().setHSL(hue, 0.28 + random() * 0.18, 0.105 + random() * 0.065));
  }
  const rock = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.86, metalness: 0.38, emissive: 0x111b36, emissiveIntensity: 0.42
  }), blocks.length);
  blocks.forEach((block, index) => {
    scratchMatrix.compose(new THREE.Vector3(block.x, block.y, block.z), new THREE.Quaternion(), new THREE.Vector3(block.sx, block.sy, block.sz));
    rock.setMatrixAt(index, scratchMatrix); rock.setColorAt(index, shades[index]);
  });
  rock.instanceMatrix.needsUpdate = true; if (rock.instanceColor) rock.instanceColor.needsUpdate = true;
  rock.frustumCulled = false; rock.receiveShadow = true; infrastructureGroup.add(rock);

  const energyRim = [];
  for (let x = -168; x <= 168; x += 12) for (const z of [-111, 111]) energyRim.push({ x, y: -2.25, z, sx: 7.2, sy: 0.22, sz: 0.42 });
  for (let z = -96; z <= 96; z += 12) for (const x of [-183, 183]) energyRim.push({ x, y: -2.25, z, sx: 0.42, sy: 0.22, sz: 7.2 });
  makeBoxInstances(infrastructureGroup, energyRim, 'teal');
  const lowerVeins = [];
  for (let x = -132; x <= 132; x += 24) for (const z of [-86, 86]) lowerVeins.push({ x, y: -8.3 + (Math.abs(x) % 3) * 0.15, z, sx: 9.2, sy: 0.3, sz: 0.55 });
  makeBoxInstances(infrastructureGroup, lowerVeins, 'glassBright');

  const haloMaterial = makeMaterial('light');
  for (const [radius, y, tube] of [[22, -36, 0.48], [13, -41, 0.34]]) {
    const halo = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 7, 72), haloMaterial);
    halo.rotation.x = Math.PI / 2; halo.position.y = y; halo.castShadow = false; infrastructureGroup.add(halo);
  }
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(9, 0), makeMaterial('glassBright'));
  core.position.set(0, -43, 0); core.rotation.set(0.2, 0.42, 0.15); core.castShadow = false; infrastructureGroup.add(core);
  const coreGlow = new THREE.PointLight(0xffdfb0, 700, 420, 2);
  coreGlow.position.set(0, -43, 0); infrastructureGroup.add(coreGlow);
  for (const [x, z] of [[-86, -48], [86, -48], [-86, 48], [86, 48]]) {
    const uplight = new THREE.PointLight(0x8fe9ff, 260, 320, 2);
    uplight.position.set(x, -26, z); infrastructureGroup.add(uplight);
  }
}

function addRoadNetwork() {
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x171d32, roughness: 0.78, metalness: 0.3, emissive: 0x050918, emissiveIntensity: 0.18 });
  const landMat = new THREE.MeshStandardMaterial({ color: 0x171d32, roughness: 0.72, metalness: 0.42, emissive: 0x080d20, emissiveIntensity: 0.24 });
  addFloatingPlatform(landMat);
  const roadWidthX = (line) => line === 0 ? 4.3 : line === -72 || line === 84 ? 3.1 : 2.2;
  for (const x of ROAD_X) {
    const road = new THREE.Mesh(new THREE.PlaneGeometry(roadWidthX(x), 220), roadMat); road.rotation.x = -Math.PI / 2; road.position.set(x, -0.035, 0); road.receiveShadow = true; infrastructureGroup.add(road);
  }
  for (const z of ROAD_Z) {
    const width = z === 0 ? 4.3 : z === -48 ? 3.0 : 2.2;
    const road = new THREE.Mesh(new THREE.PlaneGeometry(364, width), roadMat); road.rotation.x = -Math.PI / 2; road.position.set(0, -0.035, z); road.receiveShadow = true; infrastructureGroup.add(road);
  }
  const curbEntries = [];
  for (const x of ROAD_X) for (const side of [-1, 1]) curbEntries.push({ x: x + side * (roadWidthX(x) / 2 + 0.23), y: -0.025, z: 0, sx: 0.25, sy: 0.15, sz: 218 });
  for (const z of ROAD_Z) for (const side of [-1, 1]) curbEntries.push({ x: 0, y: -0.024, z: z + side * 1.28, sx: 362, sy: 0.15, sz: 0.22 });
  makeBoxInstances(infrastructureGroup, curbEntries, 'sand');
  const markings = [];
  for (const x of ROAD_X) for (let z = -103; z <= 103; z += 10.2) if (Math.abs(z) > 6) markings.push({ x, y: -0.012, z, sx: 0.17, sy: 0.025, sz: 3.0 });
  for (const z of ROAD_Z) for (let x = -174; x <= 174; x += 10.5) if (Math.abs(x) > 8) markings.push({ x, y: -0.012, z, sx: 3.1, sy: 0.025, sz: 0.17 });
  makeBoxInstances(infrastructureGroup, markings, 'sand');
  const pads = city.lots.map(lot => ({ lot, x: lot.x + lot.size / 2, y: -0.055, z: lot.z + lot.size / 2, sx: 10.8, sy: 0.12, sz: 10.8 }));
  const padMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.97, vertexColors: false }), pads.length);
  const districtColors = { 'Starward Gate': 0x313d65, 'Skyport Exchange': 0x2a3e63, 'Foundry Quarter': 0x373251, 'West Gardens': 0x30485a, 'North Quarter': 0x35415d, 'South Gardens': 0x304a55, 'Civic Core': 0x3a3d67 };
  pads.forEach((entry, index) => {
    scratchMatrix.compose(new THREE.Vector3(entry.x, entry.y, entry.z), new THREE.Quaternion(), new THREE.Vector3(entry.sx, entry.sy, entry.sz));
    padMesh.setMatrixAt(index, scratchMatrix); padMesh.setColorAt(index, new THREE.Color(districtColors[entry.lot.district] || 0x5f6a5c));
  });
  padMesh.instanceMatrix.needsUpdate = true; if (padMesh.instanceColor) padMesh.instanceColor.needsUpdate = true;
  padMesh.receiveShadow = true; padMesh.frustumCulled = false; infrastructureGroup.add(padMesh);
  railGroup = new THREE.Group(); railGroup.visible = false; infrastructureGroup.add(railGroup);
  const rail = new THREE.MeshStandardMaterial({ color: 0xb88c58, metalness: 0.63, roughness: 0.43, emissive: 0x28140b, emissiveIntensity: 0.12 });
  for (const z of [-4.0, -2.4]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(350, 0.19, 0.20), rail); beam.position.set(0, 0.12, z); beam.castShadow = true; railGroup.add(beam);
  }
  const sleepers = [];
  for (let x = -173; x < 174; x += 3.8) sleepers.push({ x, y: 0.06, z: -3.2, sx: 0.52, sy: 0.12, sz: 3.4 });
  makeBoxInstances(railGroup, sleepers, 'stone');
  const bridge = [];
  for (const z of [-84, -48, -12, 24, 60, 84]) bridge.push({ x: 180, y: 0.06, z, sx: 35, sy: 0.42, sz: 3.1 });
  makeBoxInstances(infrastructureGroup, bridge, 'concrete');
  addPlotOutlines();
}
function addInfrastructure() {
  if (infrastructureReady) return;
  infrastructureGroup = new THREE.Group(); scene.add(infrastructureGroup);
  addRoadNetwork(); infrastructureReady = true;
}
function resetCityState() {
  city = structuredClone(originalCity); builtIds = new Set();
  for (const batch of batches.values()) {
    batch.count = 0; batch.mesh.count = 0; batch.mesh.userData.featureIds.length = 0;
    batch.mesh.instanceMatrix.clearUpdateRanges();
  }
  buildIndex = 0; currentEra = 0; featureSerial = 0; setPlotsVisible(false); syncStats();
}
function setEra(eraIndex) {
  const era = ERAS[Math.max(0, Math.min(ERAS.length - 1, eraIndex))]; currentEra = era.id;
  ui.phaseNumber.textContent = `${String(era.id + 1).padStart(2, '0')} / 05 · ${era.year}`;
  ui.phaseTitle.textContent = era.title; ui.phaseCaption.textContent = era.caption;
  ui.year.textContent = era.year.toString(); ui.historyName.textContent = era.name.toUpperCase(); ui.historyCaption.textContent = era.caption;
  ui.eraStops.querySelectorAll('[data-era]').forEach(button => {
    const stage = Number(button.dataset.era); button.classList.toggle('active', stage === era.id); button.classList.toggle('past', stage < era.id);
  });
  ui.status.textContent = runState === 'complete' ? `MILLWATER / ${era.year}` : paused ? `HISTORY PAUSED / ${era.year}` : `${era.name.toUpperCase()} / ${era.year}`;
  if (railGroup) railGroup.visible = era.id >= 2;
  if (cityLight) { cityLight.intensity = era.id >= 3 ? 420 : 150; cityLight.position.set(160, 24 + era.id * 4, -16); }
}
function flushBatches() {
  for (const batch of batches.values()) {
    batch.mesh.count = batch.count;
    if (batch.count > 0) batch.mesh.instanceMatrix.addUpdateRange(0, batch.count * 16);
    batch.mesh.instanceMatrix.needsUpdate = true;
  }
}
function revealFeature(feature, flush = true) {
  const changed = new Map();
  for (const voxel of feature.voxels) {
    const batch = batches.get(voxel.material) || batches.get('concrete');
    if (batch.count >= batch.capacity) continue;
    if (!changed.has(batch)) changed.set(batch, batch.count);
    const index = batch.count++;
    scratchMatrix.makeTranslation(feature.origin.x + voxel.x + 0.5, feature.origin.y + voxel.y + 0.5, feature.origin.z + voxel.z + 0.5);
    batch.mesh.setMatrixAt(index, scratchMatrix); batch.mesh.userData.featureIds[index] = feature.id;
  }
  if (flush) for (const [batch, start] of changed) {
    batch.mesh.count = batch.count;
    batch.mesh.instanceMatrix.addUpdateRange(start * 16, (batch.count - start) * 16);
    batch.mesh.instanceMatrix.needsUpdate = true;
  }
}
function commitFeature(feature, now) {
  revealFeature(feature); builtIds.add(feature.id);
  if (feature.lotId) {
    const lot = city.lots.find(item => item.id === feature.lotId);
    if (lot) { lot.featureId = feature.id; lot.reserved = false; }
  }
  buildIndex++;
  nextBuildAt = now + BUILD_STEP_MS / SPEED_STEPS[speedIndex];
  syncStats(); updateProgress();
  if (buildIndex >= buildQueue.length) finishBuild();
}
let nextBuildAt = 0;
function updateProgress() {
  const total = buildQueue.length, progress = total ? Math.floor(100 * buildIndex / total) : 0;
  ui.progress.style.width = `${progress}%`; ui.progressText.textContent = `${String(progress).padStart(2, '0')}% BUILT`;
  ui.slider.max = String(Math.max(1, total)); ui.slider.value = String(buildIndex);
  ui.timelineFill.style.width = `${progress}%`;
  const elapsed = Math.max(0, (performance.now() - startedAt + elapsedBeforePause) / 1000);
  ui.clock.textContent = `T+${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(Math.floor(elapsed % 60)).padStart(2, '0')}`;
  ui.queueNote.textContent = `${(total - buildIndex).toLocaleString()} BUILD EVENTS TO GO`;
  const era = buildIndex ? buildQueue[Math.min(buildIndex - 1, total - 1)].era : 0;
  if (era !== currentEra) setEra(era);
}
function syncStats() {
  const stats = getCityStats(city, builtIds);
  ui.blockCount.textContent = stats.voxels.toLocaleString(); ui.buildingCount.textContent = stats.buildings.toLocaleString();
  ui.residents.textContent = stats.residents.toLocaleString();
}
function finishBuild() {
  paused = false; runState = 'complete'; buildIndex = buildQueue.length;
  setEra(ERAS.length - 1); updateProgress();
  ui.liveDot.className = 'live-dot active'; ui.status.textContent = `MILLWATER COMPLETE / ${ERAS.at(-1).year}`;
  ui.phaseTitle.textContent = 'A city becomes a world.';
  ui.phaseCaption.textContent = 'Hundreds of buildings. Five eras. The next block is yours.';
  ui.progress.style.width = '100%'; ui.progressText.textContent = '100% BUILT';
  ui.sequence.hidden = true; ui.worldControls.hidden = false; ui.blueprint.hidden = false; buildMode = true;
  ui.pauseGlyph.textContent = 'Ⅱ'; ui.pauseLabel.textContent = 'Pause'; setPlotsVisible(true);
  showToast(`${city.lots.filter(lot => lot.buildSite && lot.reserved).length} OPEN PLOTS — THE NEXT ERA IS YOURS`);
}
function startBuild({ restart = false } = {}) {
  if (runState === 'building' && !restart) return;
  if (restart || runState === 'ready') resetCityState();
  if (!infrastructureReady) addInfrastructure();
  buildQueue = city.features.slice().sort((a, b) => a.era - b.era || a.id.localeCompare(b.id));
  runState = 'building'; paused = false; startedAt = performance.now(); elapsedBeforePause = 0;
  ui.intro.hidden = true; ui.blueprint.hidden = true; ui.inspect.hidden = true; ui.sequence.hidden = false; ui.worldControls.hidden = true;
  ui.history.hidden = false; ui.slider.disabled = false;
  ui.liveDot.className = 'live-dot building'; ui.pauseGlyph.textContent = 'Ⅱ'; ui.pauseLabel.textContent = 'Pause';
  if (!cameraAdjusted || restart) { fitCityView(); beginCameraIntro(); }
  setEra(0); nextBuildAt = performance.now() + 550; updateProgress();
  showToast(restart ? `REWINDING TO ${SEED}` : '1786 / FOUNDATION LINES ARE SETTING OUT');
}
function togglePause() {
  if (runState !== 'building') return;
  paused = !paused;
  if (paused) {
    elapsedBeforePause += performance.now() - startedAt; ui.pauseGlyph.textContent = '▶'; ui.pauseLabel.textContent = 'Resume';
    ui.liveDot.className = 'live-dot'; ui.status.textContent = `HISTORY PAUSED / ${ERAS[currentEra].year}`;
  } else {
    startedAt = performance.now(); ui.pauseGlyph.textContent = 'Ⅱ'; ui.pauseLabel.textContent = 'Pause';
    ui.liveDot.className = 'live-dot building'; ui.status.textContent = `${ERAS[currentEra].name.toUpperCase()} / ${ERAS[currentEra].year}`;
    nextBuildAt = performance.now() + BUILD_STEP_MS / SPEED_STEPS[speedIndex];
  }
}
function applyHistorySnapshot(targetIndex) {
  city = structuredClone(originalCity); builtIds = new Set();
  for (const batch of batches.values()) { batch.count = 0; batch.mesh.count = 0; batch.mesh.userData.featureIds.length = 0; batch.mesh.instanceMatrix.clearUpdateRanges(); }
  const index = Math.max(0, Math.min(buildQueue.length, Math.round(targetIndex)));
  for (let i = 0; i < index; i++) {
    const feature = buildQueue[i]; revealFeature(feature, false); builtIds.add(feature.id);
    if (feature.lotId) {
      const lot = city.lots.find(item => item.id === feature.lotId);
      if (lot) { lot.featureId = feature.id; lot.reserved = false; }
    }
  }
  buildIndex = index; flushBatches();
  const era = buildIndex ? buildQueue[buildIndex - 1].era : 0; setEra(era);
  syncStats(); updateProgress(); setPlotsVisible(runState === 'complete');
}
function seekHistory(targetIndex) {
  if (runState === 'ready') return;
  if (runState === 'building' && !paused) elapsedBeforePause += performance.now() - startedAt;
  runState = 'building'; paused = true; buildMode = false; ui.blueprint.hidden = true; ui.inspect.hidden = true;
  ui.sequence.hidden = false; ui.worldControls.hidden = true; ui.liveDot.className = 'live-dot';
  ui.pauseGlyph.textContent = '▶'; ui.pauseLabel.textContent = 'Resume';
  applyHistorySnapshot(targetIndex);
  if (buildIndex >= buildQueue.length) { finishBuild(); return; }
  ui.status.textContent = `HISTORY PAUSED / ${ERAS[currentEra].year}`;
  ui.queueNote.textContent = `${(buildQueue.length - buildIndex).toLocaleString()} BUILD EVENTS TO GO`;
}
function showToast(message) {
  ui.toast.textContent = message; ui.toast.classList.add('show'); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), 2200);
}
function updateBlueprintSelection() {
  ui.blueprintGrid.querySelectorAll('[data-prefab]').forEach(button => {
    const active = button.dataset.prefab === selectedPrefab; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
  });
  ui.toolHint.textContent = `${PREFABS[selectedPrefab].label.toUpperCase()} SELECTED`;
}
function inspectFeature(id) {
  const feature = city.features.find(item => item.id === id); if (!feature) return;
  ui.inspectDistrict.textContent = feature.district.toUpperCase(); ui.inspectName.textContent = feature.label;
  ui.inspectDescription.textContent = MATERIAL_DESCRIPTIONS[feature.kind] || feature.description;
  ui.inspectBlocks.textContent = feature.voxels.length.toLocaleString(); ui.inspectHeight.textContent = feature.levels.toString();
  ui.inspectLife.textContent = ERAS[feature.era]?.year.toString() || 'PUBLIC'; ui.inspect.hidden = false;
}
function lotAt(x, z) { return city.lots.find(lot => x >= lot.x && x <= lot.x + lot.size && z >= lot.z && z <= lot.z + lot.size); }
function placeSelected(x, z) {
  const lot = lotAt(x, z); if (!lot) { showToast('CLICK INSIDE AN OUTLINED EMPTY PLOT'); return; }
  const verdict = canPlace(city, lot.id, selectedPrefab); if (!verdict.ok) { showToast(verdict.reason.toUpperCase()); return; }
  const placed = placePrefab(city, lot.id, selectedPrefab, featureSerial++);
  if (!placed.ok) { showToast(placed.reason.toUpperCase()); return; }
  revealFeature(placed.feature); builtIds.add(placed.feature.id); syncStats(); setPlotsVisible(true); ui.inspect.hidden = true;
  showToast(`${placed.feature.label.toUpperCase()} ADDED TO ${placed.lot.district.toUpperCase()}`);
}
function onPointerDown(event) {
  if (event.button !== 0 || runState === 'ready') { pointerGesture = null; return; }
  pointerGesture = { x: event.clientX, y: event.clientY, id: event.pointerId };
}
function onPointerUp(event) {
  const gesture = pointerGesture; pointerGesture = null;
  if (!gesture || event.button !== 0 || event.pointerId !== gesture.id || runState === 'ready') return;
  if ((event.clientX - gesture.x) ** 2 + (event.clientY - gesture.y) ** 2 > 16) return;
  const bounds = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1; pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const structures = Array.from(batches.values()).filter(batch => batch.count > 0).map(batch => batch.mesh);
  const intersection = raycaster.intersectObjects(structures, false)[0];
  if (intersection) {
    const id = intersection.object.userData.featureIds[intersection.instanceId];
    if (id) { inspectFeature(id); return; }
  }
  if (runState === 'complete' && buildMode) {
    const groundHit = raycaster.intersectObject(groundPicker, false)[0];
    if (groundHit) { placeSelected(groundHit.point.x, groundHit.point.z); return; }
  }
  ui.inspect.hidden = true;
}
function resetCamera() { fitCityView(); cameraAdjusted = false; }
function onResize() {
  if (!renderer) return;
  camera.aspect = window.innerWidth / Math.max(1, window.innerHeight); camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.55)); renderer.setSize(window.innerWidth, window.innerHeight, false);
  if (runState === 'ready') {
    cameraIntro = null; camera.position.set(15, 117, 336); camera.lookAt(0, 5, 0); controls.target.set(0, 5, 0); controls.update();
  } else if (!cameraAdjusted) { fitCityView(); if (runState === 'building' && !paused) beginCameraIntro(); }
}
function panCamera(event) {
  if (!['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(event.code)) return false;
  const direction = new THREE.Vector3(); camera.getWorldDirection(direction); direction.y = 0; direction.normalize();
  const right = new THREE.Vector3().crossVectors(direction, camera.up).normalize();
  const distance = Math.max(2.2, controls.getDistance() * 0.018);
  if (event.code === 'KeyW') controls.target.addScaledVector(direction, distance);
  if (event.code === 'KeyS') controls.target.addScaledVector(direction, -distance);
  if (event.code === 'KeyA') controls.target.addScaledVector(right, distance);
  if (event.code === 'KeyD') controls.target.addScaledVector(right, -distance);
  return true;
}
function changeSpeed() {
  speedIndex = (speedIndex + 1) % SPEED_STEPS.length; ui.speed.innerHTML = `${SPEED_STEPS[speedIndex]}× <small>SPEED</small>`;
  if (runState === 'building' && !paused) nextBuildAt = performance.now() + BUILD_STEP_MS / SPEED_STEPS[speedIndex];
  showToast(`TIMELINE ${SPEED_STEPS[speedIndex]}×`);
}
function onKeyDown(event) {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  const tag = event.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return;
  if (event.code === 'Enter' && runState === 'ready') { event.preventDefault(); startBuild(); return; }
  if (event.code === 'Space' && runState === 'building') { event.preventDefault(); togglePause(); return; }
  if (event.code === 'KeyR') { event.preventDefault(); startBuild({ restart: true }); return; }
  if (event.code === 'Escape') { ui.inspect.hidden = true; ui.blueprint.hidden = true; buildMode = false; return; }
  if (event.code === 'KeyB' && runState === 'complete') { ui.blueprint.hidden = !ui.blueprint.hidden; buildMode = !ui.blueprint.hidden; return; }
  if (runState === 'complete' && buildMode) {
    const slot = { Digit1: 'rowhouse', Digit2: 'rowhouse', Digit3: 'rowhouse', Digit4: 'market', Digit5: 'market', Digit6: 'market', Digit7: 'workshop', Digit8: 'workshop', Digit9: 'workshop', Digit0: 'greenhouse' }[event.code];
    if (slot) { selectedPrefab = slot; updateBlueprintSelection(); return; }
  }
  if (runState === 'complete' && panCamera(event)) event.preventDefault();
}
function onEraClick(event) {
  const button = event.target.closest('[data-era]'); if (!button || runState === 'ready') return;
  const targetEra = Number(button.dataset.era);
  const index = buildQueue.findIndex(feature => feature.era > targetEra);
  seekHistory(index < 0 ? buildQueue.length : index);
}
function animate(now) {
  requestAnimationFrame(animate);
  if (runState === 'building' && !paused && now >= nextBuildAt) {
    const feature = buildQueue[buildIndex];
    if (feature) { if (feature.era !== currentEra) setEra(feature.era); commitFeature(feature, now); }
  }
  const seconds = now * 0.001;
  if (sky) sky.material.uniforms.uTime.value = seconds;
  if (starMaterial) starMaterial.uniforms.uTime.value = seconds;
  updateCameraIntro(now); controls.update(); renderer.render(scene, camera);
}
function attachUI() {
  ui.start.addEventListener('click', () => startBuild());
  ui.restart.addEventListener('click', () => startBuild({ restart: true }));
  ui.pause.addEventListener('click', togglePause); ui.speed.addEventListener('click', changeSpeed);
  ui.slider.addEventListener('input', () => seekHistory(Number(ui.slider.value)));
  ui.eraStops.addEventListener('click', onEraClick);
  ui.closeBlueprint.addEventListener('click', () => { ui.blueprint.hidden = true; buildMode = false; });
  ui.closeInspect.addEventListener('click', () => { ui.inspect.hidden = true; });
  ui.blueprintGrid.addEventListener('click', event => {
    const button = event.target.closest('[data-prefab]'); if (!button) return;
    selectedPrefab = button.dataset.prefab; buildMode = true; updateBlueprintSelection();
  });
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointercancel', () => { pointerGesture = null; });
  renderer.domElement.addEventListener('contextmenu', event => event.preventDefault());
  window.addEventListener('keydown', onKeyDown); window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', () => { if (document.hidden && runState === 'building' && !paused) togglePause(); });
}
function boot() {
  try {
    originalCity = createCity(SEED); city = structuredClone(originalCity);
    initRenderer(); makeInstancedPaletteBatches(); attachUI();
    ui.slider.disabled = true; ui.loading.hidden = true;
    requestAnimationFrame(animate);
  } catch (error) {
    console.error(error);
    ui.loading.innerHTML = '<span>WebGL could not start. Open this project in a modern browser with graphics acceleration enabled.</span>';
    ui.loading.hidden = false; ui.status.textContent = 'GRAPHICS UNAVAILABLE';
  }
}
boot();
