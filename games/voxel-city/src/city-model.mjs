export const GRID_X = 30;
export const GRID_Z = 18;
export const LOT_SIZE = 10;
export const LOT_STRIDE = 12;
export const ROAD_X = Object.freeze(Array.from({ length: GRID_X + 1 }, (_, i) => -180 + i * LOT_STRIDE));
export const ROAD_Z = Object.freeze(Array.from({ length: GRID_Z + 1 }, (_, i) => -108 + i * LOT_STRIDE));
export const ERA_COUNT = 5;
export const ERAS = Object.freeze([
  { id: 0, year: 1786, name: 'First Ascent', title: 'A beacon above the void', caption: 'The first homes gather around a signal tower on the floating foundation.' },
  { id: 1, year: 1849, name: 'Skyport Expansion', title: 'Trade reaches the stars', caption: 'Landing terraces and bright market halls extend the city into open space.' },
  { id: 2, year: 1912, name: 'Engine Age', title: 'Power finds its rhythm', caption: 'Factories, transit and energy relays stitch the expanding districts together.' },
  { id: 3, year: 1976, name: 'Vertical Crown', title: 'The skyline rises', caption: 'Civic spires, glass towers and illuminated streets reshape the city.' },
  { id: 4, year: 2048, name: 'Living Constellation', title: 'A luminous future', caption: 'Gardens, solar roofs and skywalks connect a greener world above the stars.' }
]);
export const PREFABS = Object.freeze({
  rowhouse: { label: 'Rowhouse', footprint: [5, 5], description: 'Warm, compact homes with balconies and room for a few more neighbors.' },
  market: { label: 'Market', footprint: [7, 6], description: 'A busy corner for daily trade, shaded by a bright voxel awning.' },
  workshop: { label: 'Workshop', footprint: [7, 6], description: 'A maker’s shed with sawtooth skylights, a chimney and a useful roof.' },
  greenhouse: { label: 'Greenhouse', footprint: [7, 6], description: 'A glasshouse for herbs, seedlings and ambitious city gardeners.' }
});

const USER_BUILD_SITES = new Set([
  '1-2', '2-14', '4-4', '5-16', '7-2', '8-14', '10-4', '11-15',
  '14-2', '15-16', '17-4', '18-14', '20-2', '21-15', '23-4', '24-14',
  '26-2', '27-14', '26-5', '28-13'
]);
const FUTURE_SITES = new Set([
  '2-7', '5-9', '8-4', '10-12', '12-2', '13-15',
  '16-4', '18-10', '20-15', '22-6', '25-13', '28-14'
]);
const LANDMARKS = {
  '25-8': 'First Beacon', '26-8': 'Skyport Gate', '23-8': 'Starfall Exchange',
  '8-8': 'The Foundry Archive', '14-8': 'Civic Spire', '16-10': 'Grand Central Hall',
  '14-9': 'The Skygarden', '21-8': 'Maritime Library', '9-9': 'Northline Terminal'
};
const BUILDING_NAMES = {
  cottage: 'Voidstead Home', boathouse: 'Skyport Residence', inn: 'Wayfarer Inn', rowhouse: 'Rowhouse',
  market: 'Exchange Hall', warehouse: 'Orbital Storehouse', maritimeRow: 'Star Lane House',
  foundry: 'Foundry', mill: 'Powerworks', workerBlock: 'Workers’ Court', waterTower: 'Energy Relay',
  railStation: 'Rail Terminal', apartment: 'Apartment House', office: 'Office Tower', tower: 'Skyline Tower',
  hotel: 'Grand Hotel', civic: 'Civic Hall', library: 'City Library', greenTower: 'Garden Tower',
  solarTower: 'Solar House', cultureHouse: 'Culture House', park: 'Civic Garden', lighthouse: 'Beacon',
  tree: 'Street Tree', streetlamp: 'Streetlamp', dockCrane: 'Harbor Crane', pier: 'Pier', ship: 'Harbor Vessel',
  roofGarden: 'Roof Garden', solarRoof: 'Solar Roof', elevatedGarden: 'Skywalk Garden'
};
const NON_BUILDINGS = new Set(['tree', 'streetlamp', 'dockCrane', 'pier', 'ship', 'roofGarden', 'solarRoof', 'elevatedGarden']);
const USER_PREFAB_KINDS = new Set(Object.keys(PREFABS));

function hashSeed(seed) {
  let hash = 2166136261;
  for (const character of String(seed)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
}
function rngFor(seed) {
  let state = hashSeed(seed) || 0x9e3779b9;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
function districtFor(i, j) {
  if (i >= 22) return j <= 8 ? 'Starward Gate' : 'Skyport Exchange';
  if (i <= 8) return j >= 8 ? 'Foundry Quarter' : 'West Gardens';
  if (j <= 5) return 'North Quarter';
  if (j >= 13) return 'South Gardens';
  return 'Civic Core';
}
function eraForLot(i, j, random) {
  const harborDistance = Math.hypot(i - 25, j - 8.5);
  if (harborDistance < 2.25) return 0;
  if (harborDistance < 6.7) return 1;
  if (i <= 8 && j >= 5 && j <= 15) return 2;
  const civicDistance = Math.abs(i - 15) + Math.abs(j - 9);
  if (civicDistance <= 8) return 3;
  if (random() < 0.24) return 3;
  return 4;
}
function originForLot(i, j) { return { x: -180 + i * LOT_STRIDE + 1, z: -108 + j * LOT_STRIDE + 1 }; }
function choose(values, random) { return values[Math.floor(random() * values.length)]; }

function put(voxels, material, x, y, z) { voxels.push({ material, x, y, z }); }
function box(voxels, material, x, y, z, width, height, depth) {
  for (let dy = 0; dy < height; dy++)
    for (let dz = 0; dz < depth; dz++)
      for (let dx = 0; dx < width; dx++) put(voxels, material, x + dx, y + dy, z + dz);
}
function treeVoxels(voxels, x, z, canopy = 'leaf') {
  for (let y = 0; y < 4; y++) put(voxels, 'trunk', x, y, z);
  for (const [dx, dy, dz, mat] of [
    [0, 4, 0, canopy], [-1, 4, 0, canopy], [1, 4, 0, 'leafLight'], [0, 4, -1, 'leafLight'], [0, 4, 1, canopy],
    [-1, 5, 0, 'leafLight'], [0, 5, 0, canopy], [1, 5, 0, canopy], [0, 5, -1, canopy], [0, 5, 1, 'leafLight'],
    [-1, 4, -1, canopy], [1, 4, 1, 'leafLight'], [-1, 5, 1, canopy], [1, 5, -1, 'leafLight']
  ]) put(voxels, mat, x + dx, dy, z + dz);
}
function ringFacade(voxels, width, depth, floors, theme, { bands = 3, setbacks = false, glassy = false } = {}) {
  for (let floor = 1; floor <= floors; floor++) {
    const inset = setbacks && floor > floors - Math.max(3, Math.floor(floors * 0.32)) ? 1 : 0;
    const pane = glassy ? (floor % 4 === 0 ? 'glassBright' : 'glass') : 'window';
    for (let x = inset; x < width - inset; x++) {
      for (const z of [inset, depth - 1 - inset]) {
        const paneHere = x > inset && x < width - 1 - inset && ((x + floor) % (glassy ? 2 : 3) !== 0);
        put(voxels, paneHere ? pane : (floor % 2 ? theme.wall : theme.accent), x, floor, z);
      }
    }
    for (let z = inset + 1; z < depth - 1 - inset; z++) {
      for (const x of [inset, width - 1 - inset]) {
        const paneHere = z > inset && z < depth - 1 - inset && ((z + floor) % 2 === 0);
        put(voxels, paneHere ? pane : theme.wall, x, floor, z);
      }
    }
    if (floor % bands === 0 || floor === floors) box(voxels, theme.trim, inset, floor + 1, inset, width - 2 * inset, 1, depth - 2 * inset);
  }
  for (let y = 1; y <= floors + 1; y++) {
    const inset = setbacks && y > floors - 2 ? 1 : 0;
    for (const [x, z] of [[inset, inset], [width - 1 - inset, inset], [inset, depth - 1 - inset], [width - 1 - inset, depth - 1 - inset]])
      put(voxels, 'stone', x, y, z);
  }
}
function themeFor(era, district, random) {
  const accents = {
    0: ['brick', 'sand', 'cream'], 1: ['rust', 'copper', 'teal'], 2: ['rust', 'steel', 'brick'],
    3: ['teal', 'copper', 'blue'], 4: ['jade', 'leafLight', 'teal']
  };
  const walls = {
    0: ['cream', 'sand'], 1: ['brick', 'sand', 'cream'], 2: ['stone', 'brick', 'steel'],
    3: ['cream', 'glass', 'stone'], 4: ['cream', 'jade', 'glassBright']
  };
  const accent = choose(accents[era], random);
  const wall = choose(walls[era], random);
  return {
    wall: wall === 'glassBright' ? 'glass' : wall,
    accent: accent === 'leafLight' ? 'jade' : accent,
    trim: era < 2 ? 'sand' : era === 2 ? 'steel' : era === 3 ? 'cream' : 'leafLight',
    roof: era < 2 ? 'terracotta' : era === 2 ? 'roof' : era === 3 ? 'blue' : 'jade',
    district
  };
}
function buildingVoxels(kind, era, district, random) {
  const theme = themeFor(era, district, random), v = [];
  if (kind === 'park') {
    box(v, 'jade', 0, 0, 0, 8, 1, 8);
    for (let x = 0; x < 8; x++) for (const z of [0, 7]) put(v, 'sand', x, 1, z);
    for (let z = 0; z < 8; z++) for (const x of [0, 7]) put(v, 'sand', x, 1, z);
    box(v, 'stone', 3, 1, 3, 2, 1, 2); box(v, 'glassBright', 3, 2, 3, 2, 1, 2);
    put(v, 'light', 3, 3, 3); put(v, 'light', 4, 3, 4);
    for (const [x, z] of [[1, 1], [6, 1], [1, 6], [6, 6]]) treeVoxels(v, x, z, 'leaf');
    for (const [x, z] of [[2, 1], [5, 6], [1, 4], [6, 3]]) box(v, 'copper', x, 1, z, 1, 1, 1);
    return v;
  }
  if (kind === 'streetlamp') {
    put(v, 'stone', 0, 0, 0); box(v, 'metal', 0, 1, 0, 1, 4, 1);
    put(v, 'metal', 1, 4, 0); put(v, 'light', 2, 4, 0); put(v, 'light', 2, 5, 0);
    return v;
  }
  if (kind === 'tree') { treeVoxels(v, 0, 0, 'leaf'); return v; }
  if (kind === 'dockCrane') {
    for (const x of [0, 1, 6, 7]) box(v, 'steel', x, 0, 0, 1, 10, 1);
    box(v, 'rust', 0, 10, 0, 8, 1, 1); box(v, 'copper', 3, 11, 0, 3, 1, 1);
    box(v, 'metal', 5, 7, 0, 1, 4, 1); box(v, 'light', 3, 10, 0, 1, 1, 1);
    return v;
  }
  if (kind === 'pier') {
    box(v, 'wood', 0, 0, 0, 20, 1, 5);
    for (let x = 0; x < 20; x += 4) for (const z of [0, 4]) box(v, 'wood', x, -2, z, 1, 2, 1);
    for (let x = 2; x < 18; x += 5) put(v, 'light', x, 1, 2);
    return v;
  }
  if (kind === 'ship') {
    box(v, 'steel', 0, 0, 0, 18, 1, 5); box(v, 'red', 1, 1, 0, 16, 1, 5);
    box(v, 'cream', 5, 2, 1, 8, 2, 3); box(v, 'white', 7, 4, 1, 4, 1, 3);
    for (let x = 3; x < 17; x += 3) put(v, 'copper', x, 2, 0);
    put(v, 'light', 9, 5, 2); return v;
  }
  if (kind === 'roofGarden') {
    box(v, 'jade', 0, 0, 0, 7, 1, 7);
    for (const [x, z] of [[1, 1], [3, 1], [5, 1], [1, 5], [3, 5], [5, 5]]) {
      box(v, 'soil', x, 1, z, 1, 1, 1); put(v, 'leafLight', x, 2, z);
    }
    for (const [x, z] of [[1, 3], [5, 3]]) treeVoxels(v, x, z, 'leaf');
    put(v, 'light', 3, 1, 3); return v;
  }
  if (kind === 'solarRoof') {
    box(v, 'roof', 0, 0, 0, 8, 1, 6);
    for (let x = 1; x < 8; x += 2) for (let z = 1; z < 6; z += 2) box(v, 'solar', x, 1, z, 1, 1, 1);
    return v;
  }
  if (kind === 'elevatedGarden') {
    box(v, 'stone', 0, 0, 0, 20, 1, 3);
    for (const x of [1, 6, 12, 18]) box(v, 'steel', x, -5, 1, 1, 5, 1);
    for (const x of [2, 9, 15]) treeVoxels(v, x, 1, 'leafLight');
    return v;
  }
  if (kind === 'waterTower') {
    for (const [x, z] of [[0, 0], [5, 0], [0, 5], [5, 5]]) box(v, 'steel', x, 0, z, 1, 7, 1);
    box(v, 'stone', 0, 7, 0, 6, 1, 6); box(v, 'brick', 0, 8, 0, 6, 4, 6);
    box(v, 'cream', 0, 12, 0, 6, 1, 6); box(v, 'teal', 1, 13, 1, 4, 1, 4);
    put(v, 'light', 3, 14, 3); return v;
  }
  if (kind === 'lighthouse') {
    box(v, 'stone', 0, 0, 0, 5, 1, 5);
    for (let y = 1; y < 13; y++) box(v, y % 3 === 0 ? 'red' : 'cream', 1, y, 1, 3, 1, 3);
    box(v, 'copper', 0, 13, 0, 5, 1, 5); box(v, 'glassBright', 1, 14, 1, 3, 2, 3);
    box(v, 'light', 1, 16, 1, 3, 1, 3); box(v, 'roof', 0, 17, 0, 5, 1, 5);
    return v;
  }
  if (kind === 'civic' || kind === 'library' || kind === 'cultureHouse') {
    const width = 8, depth = 8, floors = kind === 'civic' ? 8 : 6;
    box(v, 'stone', 0, 0, 0, width, 1, depth);
    ringFacade(v, width, depth, floors, theme, { bands: 2, glassy: kind === 'cultureHouse' });
    for (const x of [0, 7]) for (const z of [0, 7]) box(v, 'copper', x, 1, z, 1, floors + 1, 1);
    box(v, theme.roof, 1, floors + 2, 1, 6, 1, 6);
    box(v, 'copper', 2, floors + 3, 2, 4, 1, 4);
    box(v, 'light', 3, floors + 4, 3, 2, 1, 2);
    for (const z of [2, 3, 4, 5]) put(v, 'cream', 3, 1, z);
    return v;
  }
  if (kind === 'railStation') {
    box(v, 'stone', 0, 0, 0, 9, 1, 8);
    for (const x of [0, 2, 4, 6, 8]) {
      box(v, 'copper', x, 1, 1, 1, 5, 1); box(v, 'copper', x, 1, 7, 1, 5, 1);
      put(v, 'glassBright', x, 3, 4);
    }
    for (let x = 0; x < 9; x++) {
      put(v, x % 2 ? 'cream' : 'teal', x, 6, 1); put(v, x % 2 ? 'teal' : 'cream', x, 6, 7);
    }
    box(v, 'roof', 0, 7, 0, 9, 1, 8); box(v, 'light', 4, 8, 3, 1, 1, 1);
    return v;
  }
  const specs = {
    cottage: [4, 4, 2, 2], boathouse: [5, 4, 2, 2], inn: [6, 5, 3, 3], rowhouse: [5, 5, 3, 4],
    maritimeRow: [6, 5, 4, 4], warehouse: [8, 7, 3, 3], market: [7, 6, 3, 3],
    foundry: [8, 7, 5, 4], mill: [7, 7, 6, 5], workerBlock: [7, 7, 6, 8],
    apartment: [7, 6, 8, 13], office: [7, 6, 10, 16], tower: [6, 6, 13, 22], hotel: [8, 7, 8, 15],
    greenTower: [7, 6, 10, 19], solarTower: [7, 7, 8, 17]
  };
  const spec = specs[kind] || specs.rowhouse;
  const [width, depth] = spec;
  const floorMin = spec[2], floorMax = spec[3];
  const floors = floorMin + Math.floor(random() * (floorMax - floorMin + 1));
  box(v, 'concrete', 0, 0, 0, width, 1, depth);
  const skyscraper = floors >= 8;
  ringFacade(v, width, depth, floors, theme, { bands: skyscraper ? 4 : 2, setbacks: skyscraper, glassy: ['office', 'tower', 'greenTower', 'solarTower', 'hotel'].includes(kind) });
  box(v, theme.roof, 0, floors + 2, 0, width, 1, depth);
  if (['warehouse', 'foundry', 'mill', 'market'].includes(kind)) {
    for (let x = 1; x < width - 1; x += 2) put(v, 'window', x, 2, depth - 1);
    for (let x = 0; x < width; x++) put(v, x % 2 ? 'copper' : 'cream', x, floors + 3, depth - 1);
  }
  if (['foundry', 'mill'].includes(kind)) {
    const chimneyX = width - 2;
    box(v, 'stone', chimneyX, floors + 3, 1, 2, 5, 2);
    box(v, 'rust', chimneyX, floors + 8, 1, 2, 1, 2);
    for (let x = 1; x < width - 2; x += 2) box(v, 'metal', x, floors + 3, 2, 1, 1, 2);
  }
  if (['cottage', 'boathouse', 'inn', 'rowhouse', 'maritimeRow'].includes(kind)) {
    box(v, 'terracotta', 0, floors + 3, 0, width, 1, depth);
    box(v, 'terracotta', 1, floors + 4, 1, width - 2, 1, depth - 2);
    box(v, 'roof', 2, floors + 5, 2, Math.max(1, width - 4), 1, Math.max(1, depth - 4));
    if (kind === 'inn' || kind === 'rowhouse') for (const x of [1, width - 2]) box(v, 'copper', x, 2, depth, 1, 1, 1);
  }
  if (kind === 'workerBlock' || kind === 'apartment') {
    for (const x of [1, width - 2]) for (let y = 2; y <= floors; y += 3) box(v, 'copper', x, y, depth, 2, 1, 1);
  }
  if (skyscraper) {
    box(v, 'metal', Math.floor(width / 2), floors + 3, Math.floor(depth / 2), 1, 3 + Math.floor(random() * 5), 1);
    put(v, 'light', Math.floor(width / 2), floors + 7, Math.floor(depth / 2));
    if (kind === 'greenTower') for (let y = 3; y < floors; y += 4) box(v, 'leafLight', 0, y, 2, 1, 1, 2);
    if (kind === 'solarTower') for (let x = 1; x < width - 1; x += 2) box(v, 'solar', x, floors + 3, 1, 1, 1, depth - 2);
  }
  return v;
}

function voxelBlueprint(kind, era, district, random) {
  return buildingVoxels(kind, era, district, random);
}
function makeFeature({ id, kind, era, district, origin, lotId = null, population = 0, seed = 'MILLWATER/07', label = null, landmark = false }) {
  const random = rngFor(`${seed}:${id}:${kind}`);
  const voxels = voxelBlueprint(kind, era, district, random);
  return {
    id, kind, era, district, origin, lotId,
    label: label || (landmark ? (LANDMARKS[lotId] || BUILDING_NAMES[kind]) : `${BUILDING_NAMES[kind] || kind} · ${String(id).split('-').slice(-2).join('/')}`),
    landmark, voxels, population,
    levels: Math.max(1, ...voxels.map(voxel => voxel.y + 1)),
    description: `${BUILDING_NAMES[kind] || kind} from ${ERAS[era].year}. ${district} grew around it.`
  };
}
function cityEraKind(era, i, j, random) {
  if (era === 0) return choose(['cottage', 'boathouse', 'inn', 'rowhouse'], random);
  if (era === 1) return choose(['warehouse', 'market', 'maritimeRow', 'inn', 'boathouse'], random);
  if (era === 2) return choose(['foundry', 'mill', 'workerBlock', 'waterTower', 'warehouse'], random);
  if (era === 3) return choose(['apartment', 'office', 'tower', 'hotel', 'library'], random);
  return choose(['greenTower', 'solarTower', 'cultureHouse', 'park', 'apartment'], random);
}

export function createCity(seed = 'MILLWATER/07') {
  const random = rngFor(seed), lots = [], features = [];
  for (let j = 0; j < GRID_Z; j++) for (let i = 0; i < GRID_X; i++) {
    const id = `${i}-${j}`, start = originForLot(i, j), district = districtFor(i, j);
    const lot = { id, i, j, x: start.x, z: start.z, size: LOT_SIZE, district, featureId: null, reserved: USER_BUILD_SITES.has(id) || FUTURE_SITES.has(id), buildSite: USER_BUILD_SITES.has(id), futureSite: FUTURE_SITES.has(id) };
    lots.push(lot);
    if (USER_BUILD_SITES.has(id)) continue;
    let era = eraForLot(i, j, random);
    if (FUTURE_SITES.has(id)) era = 4;
    let kind = cityEraKind(era, i, j, random);
    if (id === '25-8') { era = 0; kind = 'lighthouse'; }
    else if (id === '26-8') { era = 1; kind = 'market'; }
    else if (id === '23-8') { era = 1; kind = 'market'; }
    else if (id === '8-8') { era = 2; kind = 'foundry'; }
    else if (id === '9-9') { era = 2; kind = 'railStation'; }
    else if (id === '14-8') { era = 3; kind = 'civic'; }
    else if (id === '16-10') { era = 3; kind = 'library'; }
    else if (id === '14-9') { era = 4; kind = 'greenTower'; }
    else if (id === '21-8') { era = 4; kind = 'cultureHouse'; }
    const width = kind === 'lighthouse' ? 5 : kind === 'railStation' ? 9 : kind === 'civic' || kind === 'library' || kind === 'cultureHouse' ? 8 : kind === 'market' || kind === 'foundry' || kind === 'warehouse' || kind === 'mill' || kind === 'greenTower' || kind === 'solarTower' || kind === 'hotel' ? 7 : 6;
    const depth = kind === 'railStation' ? 8 : kind === 'lighthouse' ? 5 : kind === 'civic' || kind === 'library' || kind === 'cultureHouse' ? 8 : kind === 'foundry' || kind === 'warehouse' || kind === 'mill' ? 7 : 6;
    const origin = { x: start.x + Math.max(0, Math.floor((LOT_SIZE - Math.min(width, LOT_SIZE)) / 2)), y: 0, z: start.z + Math.max(0, Math.floor((LOT_SIZE - Math.min(depth, LOT_SIZE)) / 2)) };
    const population = ['cottage', 'boathouse', 'inn', 'rowhouse', 'maritimeRow', 'workerBlock', 'apartment', 'hotel', 'greenTower'].includes(kind)
      ? Math.floor((era < 2 ? 6 : era < 4 ? 22 : 18) + random() * (era < 2 ? 10 : 30)) : 0;
    const landmark = Object.hasOwn(LANDMARKS, id);
    features.push(makeFeature({ id: `block-${id}`, kind, era, district, origin, lotId: id, population, seed, landmark }));
  }
  // The rail spine, street lamps and canopy are introduced when their historical moment arrives.
  for (let index = 0; index < ROAD_X.length; index += 3) for (const z of [-94, -54, -14, 26, 66, 94]) {
    if (index < 2 && z < -60) continue;
    features.push(makeFeature({
      id: `lamp-x-${index}-${z}`, kind: 'streetlamp', era: 3, district: districtFor(Math.min(index, GRID_X - 1), 8),
      origin: { x: ROAD_X[index] + 2, y: 0, z }, seed
    }));
  }
  for (let j = 1; j < ROAD_Z.length; j += 3) for (const x of [-162, -114, -66, -18, 30, 78, 126]) {
    features.push(makeFeature({
      id: `lamp-z-${j}-${x}`, kind: 'streetlamp', era: 3, district: districtFor(15, j),
      origin: { x, y: 0, z: ROAD_Z[j] + 2 }, seed
    }));
  }
  // The last era retrofits established rooftops so the built form itself changes, not only the counter.
  const hostBuildings = features.filter(feature => feature.lotId && feature.era < 4 && !['park', 'lighthouse'].includes(feature.kind));
  for (let index = 0; index < hostBuildings.length; index += 6) {
    const host = hostBuildings[index];
    const kind = index % 12 === 0 ? 'solarRoof' : 'roofGarden';
    features.push(makeFeature({
      id: `retrofit-${host.id}`, kind, era: 4, district: host.district,
      origin: { x: host.origin.x, y: host.levels + 1, z: host.origin.z }, seed
    }));
  }
  // Pocket trees trace the main boulevards and neighborhood parks in the Living City era.
  let treeIndex = 0;
  for (const x of [-168, -132, -96, -60, -24, 12, 48, 84, 120, 156]) for (const z of [-96, -60, -24, 12, 48, 84]) {
    if ((treeIndex++ % 2) === 1) continue;
    features.push(makeFeature({ id: `tree-${treeIndex}`, kind: 'tree', era: 4, district: 'South Gardens', origin: { x, y: 0, z }, seed }));
  }
  for (const point of [[-52, 3], [22, 3], [82, 3], [117, 3]]) features.push(makeFeature({
    id: `skywalk-${point[0]}`, kind: 'elevatedGarden', era: 4, district: 'Civic Core', origin: { x: point[0], y: 10, z: -2 }, seed
  }));
  return { seed: String(seed), lots, features };
}

export function canPlace(city, lotId, kind) {
  const lot = city.lots.find(item => item.id === lotId);
  if (!lot) return { ok: false, reason: 'That plot is outside the city grid.' };
  if (!USER_PREFAB_KINDS.has(kind)) return { ok: false, reason: 'That prefab is not in the city toolkit.' };
  if (lot.featureId) return { ok: false, reason: 'That plot is already occupied.' };
  if (!lot.buildSite) return { ok: false, reason: 'That plot is not an available build site.' };
  const [width, depth] = PREFABS[kind].footprint;
  if (width > lot.size || depth > lot.size) return { ok: false, reason: 'That prefab does not fit this plot.' };
  return { ok: true, lot };
}
export function placePrefab(city, lotId, kind, ordinal = city.features.length) {
  const verdict = canPlace(city, lotId, kind);
  if (!verdict.ok) return verdict;
  const lot = verdict.lot, [width, depth] = PREFABS[kind].footprint;
  const origin = { x: lot.x + Math.floor((lot.size - width) / 2), y: 0, z: lot.z + Math.floor((lot.size - depth) / 2) };
  const feature = makeFeature({ id: `player-${String(ordinal).padStart(3, '0')}-${lotId}`, kind, era: 4, district: lot.district, origin, lotId, population: kind === 'rowhouse' ? 18 : 0, seed: `${city.seed}:PLAYER:${ordinal}` });
  city.features.push(feature); lot.featureId = feature.id; lot.reserved = false;
  return { ok: true, lot, feature };
}
export function getCityStats(city, builtIds = new Set(city.features.map(feature => feature.id))) {
  const built = city.features.filter(feature => builtIds.has(feature.id));
  const structures = built.filter(feature => !NON_BUILDINGS.has(feature.kind));
  return {
    features: built.length,
    buildings: structures.length,
    voxels: built.reduce((total, feature) => total + feature.voxels.length, 0),
    residents: built.reduce((total, feature) => total + feature.population, 0),
    landmarks: structures.filter(feature => feature.landmark).length,
    era: built.length ? Math.max(...built.map(feature => feature.era)) : 0
  };
}
