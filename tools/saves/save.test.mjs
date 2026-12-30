import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync, zstdCompressSync } from 'node:zlib';
import { readSave } from './archive.mjs';
import { decode, districtPolygons, registry, splitBlocks, unpack } from './decode.mjs';
import { current, publish, prune, verify } from './publish.mjs';
import { sync } from './sync.mjs';

// Disposable synthetic data only. No input from a local profile or game installation.
async function workspace(t) {
  const base = await mkdtemp(join(tmpdir(), 'planner-save-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const dir = join(base, 'saves'), out = join(base, 'snapshot');
  await mkdir(dir);
  return { dir, out, file: join(dir, 'test.cok') };
}

const int = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
const cat = (...parts) => Buffer.concat(parts);
const field = b => cat(int(b.length), b);
const table = (...parts) => cat(int(parts.length), ...parts.map(field));
const str = s => cat(int(s.length), Buffer.from(s));
const city = 'A Test City';

function zip(name = city, data = Buffer.from('data'), corrupt = false) {
  const local = [], central = [];
  let offset = 0;
  for (const [ext, content, method] of [
    ['SaveGameMetadata', Buffer.from(JSON.stringify({ cityName: name })), 8],
    ['SaveGameData', data, 0],
  ]) {
    const bytes = method === 8 ? deflateRawSync(content) : content;
    const filename = Buffer.from('test.' + ext);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(corrupt && method === 0 ? 0 : crc32(content), 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(content.length, 22);
    header.writeUInt16LE(filename.length, 26);
    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50);
    header.copy(index, 6, 4);
    index.writeUInt32LE(offset, 42);
    local.push(header, filename, bytes);
    central.push(index, filename);
    offset += 30 + filename.length + bytes.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(2, 8);
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(Buffer.concat(central).length, 12);
  end.writeUInt32LE(offset, 16);
  return cat(...local, ...central, end);
}

test('metadata filtering, ZIP methods, changed input, CRC and truncation', async t => {
  const { file } = await workspace(t);
  await writeFile(file, zip());
  assert.equal((await readSave(file)).data.toString(), 'data');
  await assert.rejects(readSave(file, 'invalid'), /changed/);
  await writeFile(file, zip(city, Buffer.from('broken'), true));
  assert.equal(await readSave(file, null, 'Other City'), null);
  await assert.rejects(readSave(file), /CRC/);
  await writeFile(file, zip().subarray(0, -1));
  await assert.rejects(readSave(file), /directory/);
});

test('rejects malformed frame lengths and decodes across plane boundaries', () => {
  assert.deepEqual([...unpack(Buffer.from([255, 2, 4, 2]), 2)], [255, 5, 1, 7]);
  assert.throws(() => unpack(Buffer.alloc(5), 2), /Misaligned/);
  assert.throws(() => splitBlocks(cat(int(0), int(40), int(50))), /oversized/);
  assert.throws(() => registry(field(cat(int(1), int(0), int(120)))), /Truncated/);
  const one = cat(str('BuildingPrefab'), str('Hospital'), Buffer.alloc(16));
  assert.equal(registry(field(cat(int(1), int(1), one, one))).length, 2);
  assert.throws(() => registry(field(cat(int(1), int(0), one, one))), /Unknown prefab registry/);
});

test('opaque origin tokens only yield local equality groups', () => {
  const row = i => cat(str('BuildingPrefab'), str('Name'), Buffer.alloc(16, i));
  const records = registry(field(cat(int(3), int(1), row(0), row(5), row(7), row(5))));
  assert.deepEqual(records.map(p => p.originGroup), [null, 1, 2, 1]);
  assert.deepEqual(Object.keys(records[1]), ['type', 'name', 'originGroup']);
  assert.equal(registry(field(cat(int(1), int(0), row(7))))[0].originGroup, 1);
});

function frame(bytes) {
  const compressed = zstdCompressSync(bytes);
  return cat(int(bytes.length), field(compressed));
}
function planes(buf, stride) {
  const result = [];
  let last = 0;
  for (let i = 0; i < stride; i++) {
    for (let j = i; j < buf.length; j += stride) {
      result.push(buf[j] - last);
      last = buf[j];
    }
  }
  return Buffer.from(result);
}

test('district buffers split packed node rows and ignore non-coordinate sentinels', () => {
  const ar = {
    count: 2, base: 87, row: 0, types: new Set(['Game.Areas.Area', 'Game.Areas.District']),
    columns: new Map([['Game.Areas.Node', { index: 1, flags: 36 }]]),
  };
  const a = [[0, 4, 0], [10, 4.5, 0], [0, 3, 10]];
  const b = [[-5, 0, -10], [-5, 1, 0], [10, 2, 0], [10, 1.5, -10]];
  const raw = Buffer.alloc(16 * 7);
  [...a, ...b].forEach((p, i) => {
    p.forEach((v, j) => raw.writeFloatLE(v, 16 * i + j * 4));
    raw.writeUInt32LE(0xff7fffff, 16 * i + 12);
  });
  const unpackRows = (n = 4, data = raw) => districtPolygons([ar], [
    () => cat(field(int(0)), field(cat(planes(cat(int(3), int(n)), 4), planes(data, 16)))),
  ]);
  assert.deepEqual(unpackRows(), [
    { id: 'district-87', points: a }, { id: 'district-88', points: b },
  ]);
  assert.throws(() => unpackRows(2), /vertex count/);
  assert.throws(() => unpackRows(5), /vertex count/);
  assert.throws(() => unpackRows(3), /Unexpected district/);
  assert.throws(() => unpackRows(4, Buffer.alloc(112)), /Degenerate/);
  raw.writeFloatLE(Infinity);
  assert.throws(() => unpackRows(), /district coordinate/);
  ar.columns.get('Game.Areas.Node').flags = 4;
  assert.throws(() => unpackRows(), /Unsupported district/);
});

test('synthetic game with real raster sizes, tagged edges and UTF-16 string counts', () => {
  const type = (flags, text) => cat(Buffer.from([flags]), str(text));
  const types = table(type(2, 'Game.Prefabs.PrefabData'), type(0, 'Game.Net.Road'),
    type(34, 'Game.Net.Curve'), type(2, 'Game.Net.Edge'), type(34, 'Game.Prefabs.PrefabRef'),
    type(0, 'Game.Prefabs.PowerLineData'), type(0, 'Game.Net.ElectricityConnection'),
    type(0, 'Game.Prefabs.PipelineData'), type(0, 'Game.Net.WaterPipeConnection'));
  const systems = table(str('Game.Prefabs.PrefabSystem'), str('Game.Simulation.TerrainSystem'),
    str('Game.Simulation.WaterSystem'));
  const row = (...types) => cat(int(1), int(types.length), ...types.map(int));
  const rows = table(row(0), row(1, 2, 3, 4, 6, 8), row(0, 5), row(0, 7), row(2, 3, 4, 6), row(2, 3, 4, 8));
  const pts = Array.from({ length: 12 }, (_, i) => i - 4.5);
  const coords = Buffer.alloc(48);
  pts.forEach((v, i) => coords.writeFloatLE(v, i * 4));
  const edge = (ref, node) => cat(field(planes(coords, 12)), field(cat(int(node), int(node + 1))),
    field(planes(int(ref), 4)));
  const prefabs = field(cat(int(3), int(0), str('RoadPrefab'), str('São 🚦'), Buffer.alloc(16),
    str('PowerLinePrefab'), str('High-voltage Line'), Buffer.alloc(16),
    str('PipelinePrefab'), str('Combined Small Pipe'), Buffer.alloc(16)));
  const n = 4096 ** 2;
  const terrain = Buffer.alloc(n * 4 + 68);
  terrain.writeUInt32LE(terrain.length - 4);
  for (const offset of [4, 8, 12 + 2 * n, 16 + 2 * n]) terrain.writeUInt32LE(4096, offset);
  [-7168, -7168, 14336, 14336].forEach((v, i) => terrain.writeFloatLE(v, terrain.length - 40 + i * 4));
  const water = Buffer.alloc(2048 ** 2 * 20 + 46);
  water.writeUInt32LE(water.length - 4);
  water.writeUInt32LE(2048, 20);
  water.writeUInt32LE(2048, 24);
  water.writeFloatLE(176, 28 + 16 * 2048 ** 2);
  const save = cat(int(0), ...[types, systems, rows, field(int(0)), edge(0, 21), field(int(1)), field(int(2)),
    edge(2, 31), edge(3, 41), prefabs, terrain, water].map(frame));
  const r = decode(save);
  assert.deepEqual(r.network, [{ kind: 'roads', nodes: [21, 22], pts, prefab: 'São 🚦',
    prefabType: 'RoadPrefab', tram: false }]);
  assert.equal(r.seaLevel, 176);
  assert.equal(r.water.length, 2048 ** 2 * 4);
  assert.equal(r.terrain.length, n * 2);
  assert.deepEqual(r.places, []);
  assert.deepEqual(r.lines, []);
  assert.deepEqual(r.districts, []);
  assert.deepEqual(r.paths, []);
  assert.deepEqual(r.zoning, { count: 0, zones: [], blocks: [] });
  assert.deepEqual(r.utilities, [
    { id: 'utility-4', kind: 'power', pts, nodes: [31, 32], prefab: 'High-voltage Line',
      prefabType: 'PowerLinePrefab', voltage: 'high', form: 'overhead' },
    { id: 'utility-5', kind: 'pipe', pts, nodes: [41, 42], prefab: 'Combined Small Pipe',
      prefabType: 'PipelinePrefab', contents: 'combined' },
  ]);
});

const decodeFn = data => ({
  network: [{ kind: 'roads' }], waterways: [], unresolved: 0, prefabs: [],
  terrain: data, water: data, seaLevel: 0, bounds: {},
});

test('watch respects folder, city, stability, freshness, writer lock and cached input', async t => {
  const { dir, out, file } = await workspace(t);
  const options = { dir, out, city, settle: 1, decodeFn, watch: true };
  await assert.rejects(sync({ ...options, city: undefined }), /requires --city/);
  await assert.rejects(sync({ ...options, out: join(dir, 'cache') }), /outside/);
  await writeFile(file, zip());
  await writeFile(join(dir, 'unrelated.cok'), zip('Other'));
  await writeFile(join(dir, 'partial.cok'), 'x');
  await utimes(file, 10, 10);
  await assert.rejects(sync({ ...options, city: 'Test' }), /No readable/);
  const first = await sync(options);
  assert.equal(first.status, 'published');
  assert.equal(first.skipped, 1);
  assert.equal(await sync({ ...options, previous: first.candidate }), null);
  assert.equal((await sync(options)).status, 'unchanged');
  await writeFile(file, zip(city, Buffer.from('older')));
  await utimes(file, 1, 1);
  assert.equal((await sync(options)).status, 'older');
  assert.equal((await sync({ file, out, settle: 1, decodeFn })).status, 'published');
  const latest = await verify(out);
  assert.notEqual(latest.id, first.manifest.id);
  await assert.rejects(sync({ file, out, settle: 1, city: 'wrong' }), /does not match/);
  await writeFile(join(out, '.planner-sync.lock'), 'another');
  await assert.rejects(sync(options), /owns/);
  assert.deepEqual(await verify(out), latest);
  await writeFile(join(out, latest.water.path), 'changed');
  await assert.rejects(verify(out), /Corrupt/);
});

test('unchanged watch input never opens the archive, and switching cities still checks metadata', async t => {
  const { dir, out, file } = await workspace(t);
  await writeFile(file, zip());
  const calls = [];
  const options = { dir, out, city, settle: 1, decodeFn, watch: true,
    read(...args) { calls.push(args[0]); return readSave(...args); } };
  const { candidate: previous } = await sync(options);
  assert.deepEqual(calls, [file, file]);
  calls.length = 0;
  assert.equal(await sync({ ...options, previous }), null);
  assert.deepEqual(calls, []);
  await assert.rejects(sync({ ...options, previous, city: 'Other' }), /No readable/);
  assert.deepEqual(calls, [file]);
});

test('a rotating candidate is skipped before opening and picked up on the next pass', async t => {
  const { dir, out, file } = await workspace(t);
  const other = join(dir, 'other.cok');
  await writeFile(file, zip());
  await utimes(file, 10, 10);
  await writeFile(other, zip('Other'));
  const calls = [];
  const options = { dir, out, city, settle: 1, decodeFn, watch: true };
  await assert.rejects(sync({ ...options, async read(...args) {
    calls.push(args[0]);
    if (args[0] === other) await writeFile(file, zip(city, Buffer.from('new data')));
    return readSave(...args);
  } }), /No readable/);
  assert.deepEqual(calls, [other]);
  assert.equal((await sync(options)).status, 'published');
});

test('pausing during the stability interval prevents even a ZIP metadata read', async t => {
  const { dir, out, file } = await workspace(t);
  await writeFile(file, zip());
  let reads = 0;
  const stop = new AbortController();
  const pending = sync({ dir, out, city, watch: true, settle: 10000, signal: stop.signal,
    read(...args) { reads++; return readSave(...args); } });
  const timer = setTimeout(() => stop.abort(), 50);
  try {
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(reads, 0);
    assert.equal(await current(out), null);
  } finally { clearTimeout(timer); }
});

test('staged import failures preserve the last complete snapshot', async t => {
  const { out } = await workspace(t);
  const save = { cityName: city, data: Buffer.from('test') };
  const first = await publish(out, save, { decodeFn, modifiedMs: 0 });
  await assert.rejects(publish(out, { ...save, cityName: 'other' }), /another city/);
  save.data = Buffer.from('more');
  await assert.rejects(publish(out, save), /preamble/);
  await assert.rejects(publish(out, save, { decodeFn, stillCurrent: () => false }), /changed/);
  assert.deepEqual(await readdir(join(out, 'versions')), [first.manifest.id]);
  assert.deepEqual(await current(out), first.manifest);
});

test('an explicit refresh can add an unpainted grid without rewriting an older snapshot', async t => {
  const { out } = await workspace(t);
  const save = { cityName: city, data: Buffer.from('grid') };
  const id = createHash('sha256').update(JSON.stringify(['planner-save-v1-routepaths-1', city]))
    .update(save.data).digest('hex').slice(0, 32);
  const legacy = { id, version: 1, cityName: city, modifiedMs: 5 };
  await mkdir(join(out, 'versions', id), { recursive: true });
  for (const key of ['network','terrain','water','waterways','prefabs','zoning']) {
    const path = 'versions/' + id + '/' + key + (['terrain','water'].includes(key)?'.bin':'.json');
    const bytes = key === 'zoning' ? '{"count":0,"zones":[],"blocks":[]}' : '[]';
    legacy[key] = { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    await writeFile(join(out, path), bytes);
  }
  await writeFile(join(out, 'snapshot.json'), JSON.stringify(legacy));
  assert.equal((await publish(out, save, { modifiedMs: 5 })).status, 'unchanged');
  const grid = [{ pos:[80,12,0], direction:[0,1], size:[2,1], runs:[[0,0,2]] }];
  const decoded = { ...decodeFn(save.data), zoning: { count:0, zones:[], blocks:[], grid } };
  const options = { decodeFn: () => decoded, modifiedMs:5, allowRollback:true };
  const { manifest } = await publish(out, save, options);
  assert.notEqual(manifest.id, id);
  assert.equal(manifest.zoning.count, 0);
  assert.equal(manifest.zoning.gridCells, 2);
  assert.deepEqual(JSON.parse(await readFile(join(out, manifest.zoning.path))).grid, grid);
  assert.equal(JSON.parse(await readFile(join(out, legacy.zoning.path))).grid, undefined);
  assert.equal((await publish(out, save, options)).status, 'unchanged');
});

test('prune respects active, recent and modified cache entries', async t => {
  const { out } = await workspace(t);
  const versions = [];
  for (let i = 1; i <= 6; i++) {
    const { manifest } = await publish(out, { cityName: city, data: Buffer.from([i]) },
      { decodeFn, modifiedMs: i });
    versions.push(manifest);
    await utimes(join(out, 'versions', manifest.id, '.planner-cache.json'), i, i);
  }
  await writeFile(join(out, versions[0].terrain.path), 'user file');
  await prune(out, versions[5]);
  assert.equal((await readFile(join(out, versions[0].terrain.path))).toString(), 'user file');
  assert.deepEqual((await readdir(join(out, 'versions'))).sort(),
    [0, 3, 4, 5].map(i => versions[i].id).sort());
  assert.deepEqual(await verify(out), versions[5]);
});

test('v1 manifests with or without place and line files remain readable', async t => {
  const { out } = await workspace(t);
  const { manifest } = await publish(out, { cityName: city, data: Buffer.from('demo') },
    { decodeFn, modifiedMs: 1 });
  assert.equal(manifest.places.count, 0);
  assert.equal(manifest.lines.count, 0);
  assert.equal(manifest.lines.pathCount, 0);
  assert.equal(manifest.districts.count, 0);
  assert.equal(manifest.paths.count, 0);
  assert.equal(manifest.zoning.count, 0);
  assert.equal(manifest.utilities.count, 0);
  await writeFile(join(out, manifest.utilities.path), 'changed');
  await assert.rejects(verify(out), /Corrupt snapshot file for utilities/);
  delete manifest.utilities;
  await writeFile(join(out, 'snapshot.json'), JSON.stringify(manifest));
  assert.deepEqual(await verify(out), manifest);
  await writeFile(join(out, manifest.zoning.path), 'changed');
  await assert.rejects(verify(out), /Corrupt snapshot file for zoning/);
  delete manifest.zoning;
  await writeFile(join(out, 'snapshot.json'), JSON.stringify(manifest));
  assert.deepEqual(await verify(out), manifest);
  await writeFile(join(out, manifest.paths.path), 'changed');
  await assert.rejects(verify(out), /Corrupt snapshot file for paths/);
  delete manifest.paths;
  await writeFile(join(out, 'snapshot.json'), JSON.stringify(manifest));
  assert.deepEqual(await verify(out), manifest);
  await writeFile(join(out, manifest.districts.path), 'changed');
  await assert.rejects(verify(out), /Corrupt snapshot file for districts/);
  delete manifest.districts;
  await writeFile(join(out, 'snapshot.json'), JSON.stringify(manifest));
  assert.deepEqual(await verify(out), manifest);
  await writeFile(join(out, manifest.lines.path), 'changed');
  await assert.rejects(verify(out), /Corrupt snapshot file for lines/);
  delete manifest.places;
  delete manifest.lines;
  delete manifest.network.coverage;
  await writeFile(join(out, 'snapshot.json'), JSON.stringify(manifest));
  assert.deepEqual(await verify(out), manifest);
});
