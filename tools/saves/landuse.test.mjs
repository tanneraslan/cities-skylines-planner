import test from 'node:test';
import assert from 'node:assert/strict';
import { unpack } from './decode.mjs';
import { zoningOf } from './landuse.mjs';
import { runCorners, zoningRuns, zoneAt, gridCellAt, gridRuns } from '../../src/zoning.mjs';

function planes(buf, stride) {
  const result = [];
  let prior = 0;
  for (let k = 0; k < stride; k++) {
    for (let i = k; i < buf.length; i += stride) {
      result.push(buf[i] - prior);
      prior = buf[i];
    }
  }
  return Buffer.from(result);
}

function data() {
  const block = Buffer.alloc(56), valid = Buffer.alloc(32);
  const rows = [
    [[100, 123, -30, 0, 1], [5, 2], [0, 5, 0, 2]],
    [[-100, 124, 300, 1, 0], [4, 1], [1, 3, 0, 1]],
  ];
  rows.forEach(([pos, size, bounds], i) => {
    pos.forEach((v, k) => block.writeFloatLE(v, i * 28 + k * 4));
    size.forEach((v, k) => block.writeInt32LE(v, i * 28 + 20 + k * 4));
    bounds.forEach((v, k) => valid.writeInt32LE(v, i * 16 + k * 4));
  });
  const counts = Buffer.alloc(8);
  counts.writeUInt32LE(10);
  counts.writeUInt32LE(4, 4);
  const cells = Buffer.alloc(14 * 6);
  [
    [8, 20], [40, 20], [8, 0], [10, 20], [9, 20],
    [8, 30], [8, 40], [8, 40], [0, 40], [8, 40],
    [8, 20], [8, 50], [8, 99], [8, 20],
  ].forEach(([flags, code], j) => {
    cells.writeUInt16LE(flags, j * 6);
    cells.writeUInt16LE(code, j * 6 + 2);
    cells.writeUInt16LE(32767, j * 6 + 4);
  });
  const types = new Map([
    [102, { name: 'Housing', originGroup: 4 }],
    [103, { name: 'Shops' }], [104, { name: 'Office' }], [105, { name: 'Mill' }],
  ]);
  const zones = Buffer.from([20, 0, 1, 7, 30, 0, 2, 0, 40, 0, 3, 15, 50, 0, 3, 0]);
  const layouts = [
    { types: new Set(['Game.Prefabs.ZoneData']), base: 102, count: 4 },
    { types: new Set(['Game.Zones.Block']), count: 2 },
  ];
  const raw = () => Buffer.concat([planes(counts, 4), planes(cells, 6)]);
  const read = () => Object.assign(key => ({
    'Game.Prefabs.ZoneData': zones, 'Game.Zones.ValidArea': valid, 'Game.Zones.Block': block,
  })[key], { raw });
  return { block, valid, counts, cells, zones, decode: () => zoningOf(layouts, read, types, unpack) };
}

test('zoning keeps primary painted cells, handles gaps, and joins through zone IDs', () => {
  const result = data().decode();
  assert.equal(result.count, 8);
  assert.deepEqual(result.blocks[0].runs, [[0, 0, 2, 20], [1, 0, 1, 30], [1, 1, 2, 40], [1, 4, 1, 40]]);
  assert.deepEqual(result.blocks[1].runs, [[0, 1, 1, 50], [0, 2, 1, 99]]);
  assert.deepEqual(result.zones.map(z => z.kind), ['residential', 'commercial', 'office', 'industrial', 'other']);
  assert.equal(result.zones[0].originGroup, 4);
  assert.equal(result.zones.at(-1).prefab, null);
  assert.equal([...zoningRuns(result)].reduce((sum, r) => sum + r.count, 0), result.count);
});

test('empty game grid includes unpainted primary slots only, independent of the painted totals', () => {
  const item = data();
  const { grid } = item.decode();
  assert.deepEqual(grid[0].runs, [[0, 0, 3], [1, 0, 3], [1, 4, 1]]);
  assert.deepEqual(grid[1].runs, [[0, 1, 2]]);
  for (let i = 2; i < item.cells.length; i += 6) item.cells.writeUInt16LE(0, i);
  assert.deepEqual(item.decode(), { count: 0, zones: [], blocks: [], grid });
  const zoning = item.decode();
  assert.equal(zoneAt(zoning, [100, 26]), null);
  assert.deepEqual(gridCellAt(zoning, [100, 26]), {
    points: [[104, 22], [96, 22], [96, 30], [104, 30]], depthFromStreet: 1,
  });
  assert.equal(gridCellAt(zoning, [92, 26]), null);
  assert.equal(gridCellAt(zoning, [84, 26]), null);
  assert.equal([...gridRuns(zoning)].reduce((sum, r) => sum + r.count, 0), 9);
  item.cells.fill(0);
  assert.deepEqual(item.decode().grid, []);
  assert.equal(gridCellAt({blocks:[]}, [100, 26]), null);
});

test('plan corners are north-up and hit testing preserves 8 m cells under rotation', () => {
  const zoning = data().decode();
  const [first] = [...zoningRuns(zoning)];
  assert.deepEqual(first.points, [[120, 22], [104, 22], [104, 30], [120, 30]]);
  assert.equal(zoneAt(zoning, [116, 26]).prefab, 'Housing');
  assert.equal(zoneAt(zoning, [100, 26]), null);
  assert.equal(zoneAt(zoning, [116, 30]).prefab, 'Shops');
  assert.equal(zoneAt(zoning, [-100, -296]).prefab, 'Mill');
  assert.equal(zoneAt(zoning, [-100, -304]).id, 99);
  assert.equal(zoneAt(null, [0, 0]), null);
  assert.deepEqual([...zoningRuns(null)], []);
  for (const angle of [0.77, 2.45, 3.4]) {
    const block = zoning.blocks[0];
    block.direction = [Math.cos(angle), Math.sin(angle)];
    for (const run of block.runs) {
      const [a, b, c] = runCorners(block, run);
      assert.ok(Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1]) - run[2] * 8) < 1e-8);
      assert.ok(Math.abs(Math.hypot(c[0] - b[0], c[1] - b[1]) - 8) < 1e-8);
      assert.equal(zoneAt(zoning, [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2])?.id, run[3]);
    }
  }
});

test('bad cell counts, transforms, duplicate indices and invalid bounds are rejected', () => {
  let item = data();
  item.counts.writeUInt32LE(9);
  assert.throws(item.decode, /dimensions/);
  item = data();
  item.block.writeFloatLE(Infinity, 12);
  assert.throws(item.decode, /transform/);
  item = data();
  item.valid.writeInt32LE(10, 4);
  assert.throws(item.decode, /extents/);
  item = data();
  item.zones.writeUInt16LE(20, 4);
  assert.throws(item.decode, /Duplicate/);
  item = data();
  item.valid.writeInt32LE(5);
  item.valid.writeInt32LE(0, 4);
  assert.equal(item.decode().count, 2);
});
