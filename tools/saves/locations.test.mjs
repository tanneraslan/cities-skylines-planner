import assert from 'node:assert/strict';
import test from 'node:test';
import { linesOf, placesOf, serviceCoverage } from './locations.mjs';

function values(method, ...numbers) {
  const bytes = Buffer.alloc(4 * numbers.length);
  numbers.forEach((v, i) => bytes[method](v, i * 4));
  return bytes;
}
const floats = (...items) => values('writeFloatLE', ...items);
const ints = (...items) => values('writeUInt32LE', ...items);
const transform = (...pos) => floats(...pos, 0, 0, 0, 1);
const columns = ar => (name, width) => {
  assert.equal(ar.parts[name].length, width * ar.count);
  return ar.parts[name];
};
const ar = (base, count, tags, parts = {}) => ({
  base, count, types: new Set([...tags.map(t => 'Game.' + t), ...Object.keys(parts)]), parts,
});
const lookup = new Map([
  [3, { type: 'BuildingPrefab', name: 'MedicalClinic01', originGroup: 82 }],
  [4, { type: 'TransportStopPrefab', name: 'Bus Stop' }],
  [5, { type: 'TransportLinePrefab', name: 'Cargo Ship Route' }],
  [6, { type: 'TransportLinePrefab', name: 'Subway Line' }],
]);

test('maps lot, service and stop transforms and isolates external connections', () => {
  const building = ar(10, 1, ['Buildings.Building', 'Buildings.Hospital'], {
    'Game.Objects.Transform': transform(10, 45, -2),
    'Game.Prefabs.PrefabRef': ints(3),
  });
  const bus = {
    'Game.Objects.Transform': transform(11, 45, -3),
    'Game.Prefabs.PrefabRef': ints(4),
  };
  const data = [
    ar(3, 1, ['Prefabs.PrefabData'], { 'Game.Prefabs.BuildingData': ints(2, 3, 1) }),
    building,
    ar(11, 1, ['Routes.TransportStop', 'Routes.BusStop'], bus),
    ar(12, 1, ['Routes.TransportStop', 'Routes.BusStop', 'Objects.OutsideConnection',
      'Buildings.FireStation', 'Buildings.Hospital'], bus),
    ar(13, 1, ['Routes.TransportStop', 'Routes.MailBox'], bus),
    ar(14, 1, ['Routes.TransportStop', 'Routes.BicycleParking'], bus),
    ar(15, 1, ['Routes.TransportStop', 'Routes.WorkStop'], bus),
  ];
  const { places, stopIndex } = placesOf(data, columns, lookup);
  assert.deepEqual(places.map(p => p.kind), ['building', 'stop', 'connection']);
  assert.deepEqual(places[0], {
    kind: 'building', pos: [10, 45, -2], rotation: [0, 0, 0, 1], lot: [2, 3], service: 'health',
    flags: ['Hospital'], prefab: 'MedicalClinic01', prefabType: 'BuildingPrefab', originGroup: 82,
  });
  assert.equal(places[2].service, 'transit');
  assert.equal(places[2].originGroup, null);
  assert.deepEqual(places[2].flags, ['BusStop', 'OutsideConnection']);
  assert.deepEqual([...stopIndex], [[11, 1], [12, 2]]);
  building.parts['Game.Objects.Transform'].writeFloatLE(NaN);
  assert.throws(() => placesOf(data, columns, lookup), /Invalid mapped/);
});

test('waypoints sort by index within their actual line and only link colocated stops', () => {
  const data = [
    ar(20, 2, ['Routes.TransportLine'], {
      'Game.Prefabs.PrefabRef': ints(5, 6),
      'Game.Routes.RouteNumber': ints(10, 20),
      'Game.Routes.Color': Buffer.from([0, 255, 34, 255, 2, 3, 4, 255]),
    }),
    ar(30, 4, [], {
      'Game.Common.Owner': ints(20, 20, 21, 777),
      'Game.Routes.Waypoint': ints(1, 0, 0, 0),
      'Game.Routes.Position': floats(0, 0, 1, 0, 0, 0, 0, 0, 2, 0, 0, 3),
      'Game.Routes.Connected': ints(50, 50, 999, 50),
    }),
  ];
  const places = { stopIndex: new Map([[50, 0]]), places: [{ pos: [0, 0, 0] }] };
  const [ship, metro] = linesOf(data, columns, lookup, places);
  assert.deepEqual(ship, {
    id: 'line-20', prefab: 'Cargo Ship Route', number: 10, type: 'ship', cargo: true, pathReason: 'missing-segments',
    color: '#00FF22', waypoints: [{ pos: [0, 0, 0], place: 0 }, { pos: [0, 0, 1], place: null }],
  });
  assert.equal(metro.type, 'metro');
  assert.equal(metro.cargo, false);
  assert.equal(metro.waypoints[0].place, null);
  data[1].parts['Game.Routes.Waypoint'].writeUInt32LE(2, 0);
  assert.throws(() => linesOf(data, columns, lookup, places), /Non-contiguous/);
});

test('building assignments only reference districts present in this snapshot', () => {
  const buildings = ar(70, 3, ['Buildings.Building'], {
    'Game.Objects.Transform': Buffer.concat([transform(1, 2, 3), transform(4, 5, 6), transform(-1, -2, -3)]),
    'Game.Prefabs.PrefabRef': ints(3, 3, 3),
    'Game.Areas.CurrentDistrict': ints(45, 0xffffffff, 999),
  });
  const { places } = placesOf([buildings], columns, lookup, new Set(['district-45']));
  assert.equal(places[0].district, 'district-45');
  assert.ok(!('district' in places[1]) && !('district' in places[2]));
});

test('road coverage preserves nine raw score pairs and distinguishes missing from zero', () => {
  const a = { columns: new Map([['Game.Net.ServiceCoverage', { index: 0, flags: 4 }]]), count: 2 };
  const buf = Buffer.alloc(152);
  assert.equal(serviceCoverage(a, [buf]), null);
  buf.writeUInt32LE(9, 0);
  buf.writeUInt32LE(9, 76);
  buf.writeFloatLE(12.5, 80);
  buf.writeFloatLE(23, 148);
  const scores = serviceCoverage(a, [buf]);
  assert.equal(scores[0].length, 9);
  assert.deepEqual(scores[0][8], [0, 0]);
  assert.deepEqual(scores[1][0], [12.5, 0]);
  assert.deepEqual(scores[1][8], [0, 23]);
  assert.equal(serviceCoverage(a, [buf.subarray(0, 151)]), null);
  buf.writeFloatLE(Infinity, 100);
  assert.equal(serviceCoverage(a, [buf]), null);
});
