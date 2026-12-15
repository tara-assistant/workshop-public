import test from 'node:test';
import assert from 'node:assert/strict';
import { createCity, canPlace, getCityStats, placePrefab, PREFABS, ERAS, GRID_X, GRID_Z, ROAD_X, ROAD_Z } from '../src/city-model.mjs';

test('same seed creates the same complete city and other seeds alter its authored variation', () => {
  assert.deepEqual(createCity('MILLWATER/07'), createCity('MILLWATER/07'));
  assert.notDeepEqual(createCity('MILLWATER/07'), createCity('MILLWATER/08'));
});

test('the floating metropolis spans a 30 by 18 lot grid with no water lots', () => {
  const city = createCity();
  assert.equal(GRID_X, 30);
  assert.equal(GRID_Z, 18);
  assert.equal(city.lots.length, 540);
  assert.equal(ROAD_X.length, GRID_X + 1);
  assert.equal(ROAD_Z.length, GRID_Z + 1);
  assert.ok(city.lots.every(lot => !('water' in lot)));
  assert.ok(city.features.every(feature => feature.kind !== 'ship' && feature.kind !== 'pier'));
  assert.ok(city.features.every(feature => feature.voxels.every(voxel => voxel.material !== 'water')));
});

test('five eras contain hundreds of unique structure and public-realm events', () => {
  const city = createCity();
  assert.equal(ERAS.length, 5);
  for (const era of ERAS) assert.ok(city.features.filter(feature => feature.era === era.id).length > 10, `${era.year} has construction events`);
  const buildings = city.features.filter(feature => feature.lotId && feature.kind !== 'park');
  assert.ok(buildings.length > 450, `expected a dense metropolis; saw ${buildings.length} buildings`);
  assert.ok(city.features.length > 650, `expected transit, canopy and skyline details; saw ${city.features.length} events`);
  assert.ok(city.features.some(feature => feature.label === 'First Beacon'));
  assert.ok(city.features.some(feature => feature.label === 'Skyport Gate'));
  assert.ok(city.features.some(feature => feature.label === 'Civic Spire'));
  assert.ok(!city.features.some(feature => feature.kind === 'ship' || feature.kind === 'pier'));
  assert.ok(city.features.some(feature => feature.kind === 'roofGarden'));
  assert.ok(city.features.some(feature => feature.kind === 'elevatedGarden'));
});

test('every voxel building stays within its 10-cell plot and has a real 3D profile', () => {
  const city = createCity();
  for (const feature of city.features.filter(item => item.lotId)) {
    const lot = city.lots.find(item => item.id === feature.lotId);
    assert.ok(lot, `${feature.id} has a plot`);
    for (const voxel of feature.voxels) {
      assert.ok(feature.origin.x + voxel.x >= lot.x && feature.origin.x + voxel.x < lot.x + lot.size, `${feature.id} x`);
      assert.ok(feature.origin.z + voxel.z >= lot.z && feature.origin.z + voxel.z < lot.z + lot.size, `${feature.id} z`);
      assert.ok(voxel.y >= 0 && voxel.y < 40, `${feature.id} y`);
    }
    assert.ok(feature.levels >= 2, `${feature.id} rises above its foundation`);
  }
});

test('twenty build sites remain usable after the story, and reject an occupied lot', () => {
  const city = createCity();
  const sites = city.lots.filter(lot => lot.buildSite && lot.reserved);
  assert.equal(sites.length, 20);
  const lot = sites[0];
  for (const kind of Object.keys(PREFABS)) assert.equal(canPlace(city, lot.id, kind).ok, true, `${kind} fits ${lot.id}`);
  const placed = placePrefab(city, lot.id, 'market', 0);
  assert.equal(placed.ok, true);
  assert.equal(placed.feature.kind, 'market');
  assert.ok(placed.feature.voxels.length > 70);
  assert.deepEqual(canPlace(city, lot.id, 'rowhouse'), { ok: false, reason: 'That plot is already occupied.' });
  assert.equal(canPlace(city, 'unknown-plot', 'rowhouse').ok, false);
  assert.equal(canPlace(city, city.lots.find(item => !item.buildSite).id, 'market').ok, false);
});

test('documented default city counts stay exact', () => {
  const city = createCity('MILLWATER/07');
  assert.equal(city.lots.length, 540);
  assert.deepEqual(getCityStats(city), { features: 723, buildings: 520, voxels: 227061, residents: 5839, landmarks: 9, era: 4 });
});

test('live city accounting is based on construction events that have actually occurred', () => {
  const city = createCity();
  assert.deepEqual(getCityStats(city, new Set()), { features: 0, buildings: 0, voxels: 0, residents: 0, landmarks: 0, era: 0 });
  const complete = getCityStats(city);
  assert.ok(complete.buildings > 450);
  assert.ok(complete.voxels > 25000, `expected substantial voxel architecture; saw ${complete.voxels}`);
  assert.ok(complete.residents > 1000);
  assert.ok(complete.landmarks >= 8);
  assert.equal(complete.era, 4);
});
