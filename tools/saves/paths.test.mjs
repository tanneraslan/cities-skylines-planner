import { test } from 'node:test';
import assert from 'node:assert/strict';
import { laneModes, pathKind, roadModes } from './paths.mjs';

const refs = new Map([
  [1, { type: 'NetLanePrefab', name: 'Pedestrian Pavement Lane 3' }],
  [2, { type: 'NetLanePrefab', name: 'Bicycle Path Lane 1.5' }],
  [3, { type: 'NetLaneGeometryPrefab', name: 'Bicycle Drive Lane 1.5' }],
  [4, { type: 'NetLanePrefab', name: 'Bicycle Parking Lane - 0.25x2' }],
  [5, { type: 'NetLaneGeometryPrefab', name: 'Bike Car Lane Line' }],
  [6, { type: 'NetLaneGeometryPrefab', name: 'Invisible Bicycle Twoway Lane 1.5' }],
  [7, { type: 'NetLanePrefab', name: 'Tiled Pedestrian Lane 3' }],
]);
function lane(tag, pairs, role = 'EdgeLane') {
  return {
    count: pairs.length, pairs,
    types: new Set(['Game.Net.Lane', 'Game.Net.' + tag, 'Game.Net.' + role,
      'Game.Common.Owner', 'Game.Prefabs.PrefabRef']),
  };
}
const read = ar => key => {
  const bytes = Buffer.alloc(ar.count * 4);
  ar.pairs.forEach((p, i) => bytes.writeUInt32LE(p[key === 'Game.Common.Owner' ? 0 : 1], i * 4));
  return bytes;
};

test('usable paths and bike-equipped roads require longitudinal lane ownership', () => {
  const modes = laneModes([
    lane('PedestrianLane', [[10, 1], [20, 1], [50, 7]]),
    lane('CarLane', [[20, 2], [30, 2], [40, 3], [60, 4], [61, 5], [62, 6]]),
    lane('CarLane', [[63, 2]], 'NodeLane'),
    lane('CarLane', [[64, 1]]),
  ], read, refs);
  const path = { type: 'PathwayPrefab', name: 'Pavement Path' };
  assert.equal(pathKind(path, modes.get(10)), 'walk');
  assert.equal(pathKind(path, modes.get(20)), 'shared');
  assert.equal(pathKind(path, modes.get(30)), 'cycle');
  assert.equal(pathKind({ ...path, name: 'Invisible Pedestrian Path' }, modes.get(10)), null);
  assert.equal(pathKind({ ...path, name: 'Quay Path' }, modes.get(10)), null);
  const street = { type: 'RoadPrefab', name: 'Pedestrian Street Small' };
  assert.equal(pathKind(street, modes.get(50)), null);
  assert.deepEqual(roadModes(street, modes.get(50)), { pedestrian: true });
  assert.deepEqual(roadModes({ type: 'RoadPrefab', name: 'Road' }, modes.get(40)), { cycle: true });
  assert.deepEqual(roadModes(street, null), {});
  for (let i = 60; i <= 64; i++) assert.equal(modes.has(i), false);
});
