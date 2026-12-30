import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { check } from './archive.mjs';
import { decode } from './decode.mjs';

const schema = 1;
const sha = data => createHash('sha256').update(data).digest('hex');
// Different decoders must never publish different bytes to the same immutable
// version directory. Keep an unchanged legacy snapshot active during watching.
const saveID = (city, data, legacy = false) => createHash('sha256')
  .update(JSON.stringify([legacy ? 'planner-save-v1-routepaths-1' : 'planner-save-v1-grid-1', city]))
  .update(data).digest('hex').slice(0, 32);

export async function current(out) {
  try {
    const item = JSON.parse(await readFile(join(out, 'snapshot.json'), 'utf8'));
    check(item.version === schema && /^[a-f0-9]{32}$/.test(item.id),
      'Output has an unrecognized snapshot.json. Choose a separate output folder.');
    return item;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

const members = manifest => ['network', 'terrain', 'water', 'waterways', 'prefabs',
  ...['places', 'lines', 'districts', 'paths', 'zoning', 'utilities'].filter(key => Object.hasOwn(manifest, key))];
async function verifyFiles(out, manifest) {
  for (const key of members(manifest)) {
    const item = manifest[key];
    check(item?.path === 'versions/' + manifest.id + '/' + key +
      (['terrain', 'water'].includes(key) ? '.bin' : '.json'), 'Unexpected snapshot file path');
    const p = join(out, item.path);
    const status = await lstat(p);
    check(status.isFile() && status.size === item.bytes && status.size <= 512 * 1024 ** 2 &&
      sha(await readFile(p)) === item.sha256,
      'Corrupt snapshot file for ' + key);
  }
}

export async function verify(out) {
  const manifest = await current(out);
  check(manifest, 'No published snapshot exists yet.');
  await verifyFiles(out, manifest);
  return manifest;
}

// Cache only. Never walk recursively or remove unmarked files, changed files or other cities.
const marker = '.planner-cache.json';
export async function prune(out, active) {
  const versions = join(out, 'versions');
  const candidates = [];
  for (const entry of await readdir(versions, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[0-9a-f]{32}$/.test(entry.name) || entry.name === active.id) continue;
    const dir = join(versions, entry.name);
    const tag = join(dir, marker);
    try {
      const info = await lstat(tag);
      if (!info.isFile() || info.size > 16384) continue;
      const old = JSON.parse(await readFile(tag, 'utf8'));
      if (old.version === schema && old.id === entry.name && old.cityName === active.cityName) {
        candidates.push({ dir, tag, old, time: info.mtimeMs });
      }
    } catch { /* Preserve unrecognized folders. */ }
  }
  candidates.sort((a, b) => b.time - a.time);
  for (const { dir, tag, old, time } of candidates.slice(2)) {
    if (time > Date.now() - 5 * 60000) continue;
    try {
      const names = members(old);
      if ((await readdir(dir)).length !== names.length + 1) continue;
      await verifyFiles(out, old);
      if ((await current(out))?.id !== active.id) return;
      for (const key of names) await unlink(join(out, old[key].path));
      await unlink(tag);
      await rmdir(dir);
    } catch { /* Preserve modified or busy cache entries. */ }
  }
}

export async function publish(out, { cityName, data }, {
  modifiedMs, decodeFn = decode, stillCurrent = async () => true, allowRollback = false,
} = {}) {
  const id = saveID(cityName, data);
  const last = await current(out);
  if (last) {
    check(last.cityName === cityName, 'Output belongs to another city. Choose a separate --out folder.');
    if (last.id === id || (!allowRollback && last.zoning?.gridCells === undefined &&
      last.id === saveID(cityName, data, true))) {
      await verifyFiles(out, last);
      return { status: 'unchanged', manifest: last };
    }
    if (!allowRollback && modifiedMs < last.modifiedMs) return { status: 'older', manifest: last };
  }
  const decoded = decodeFn(data);
  const { network, terrain, water, bounds, seaLevel, prefabs, waterways, unresolved,
    places = [], lines = [], districts = [], paths = [], utilities = [],
    zoning = { count: 0, zones: [], blocks: [] } } = decoded;
  const roads = network.filter(edge => edge.kind === 'roads').length;
  const manifest = {
    version: schema, id, cityName, createdAt: new Date().toISOString(), modifiedMs,
    bounds, seaLevel,
    network: { roads, rails: network.length - roads, unresolved, coverage: network.filter(e => e.coverage).length },
    terrain: { width: 4096, height: 4096, format: 'u16le', scale: 1 / 16 },
    water: { width: 2048, height: 2048, format: 'f32le', scale: 1 },
    waterways: { count: waterways.length },
    prefabs: { count: prefabs.length },
    places: { count: places.length, buildings: places.filter(p => p.kind === 'building').length,
      stops: places.filter(p => p.kind === 'stop').length, connections: places.filter(p => p.kind === 'connection').length },
    lines: { count: lines.length, pathCount: lines.filter(line => line.path).length },
    districts: { count: districts.length },
    zoning: { count: zoning.count, gridCells: zoning.grid?.reduce((total, block) =>
      total + block.runs.reduce((n, run) => n + run[2], 0), 0) ?? null },
    utilities: { count: utilities.length, power: utilities.filter(e => e.kind === 'power').length,
      pipe: utilities.filter(e => e.kind === 'pipe').length },
    paths: { count: paths.length, walk: paths.filter(p => p.kind === 'walk').length,
      cycle: paths.filter(p => p.kind === 'cycle').length, shared: paths.filter(p => p.kind === 'shared').length },
  };
  const versions = join(out, 'versions');
  const temp = join(versions, '.tmp-' + randomUUID());
  const next = join(out, '.snapshot-' + randomUUID());
  const staged = [];
  await mkdir(versions, { recursive: true });
  await mkdir(temp);
  try {
    for (const [key, value] of Object.entries({ network, terrain, water, waterways, prefabs,
      places, lines, districts, paths, zoning, utilities })) {
      const binary = Buffer.isBuffer(value);
      const bytes = binary ? value : Buffer.from(JSON.stringify(value));
      const name = key + (binary ? '.bin' : '.json');
      Object.assign(manifest[key], {
        path: 'versions/' + id + '/' + name, bytes: bytes.length, sha256: sha(bytes),
      });
      staged.push(join(temp, name));
      await writeFile(staged.at(-1), bytes, { flag: 'wx', flush: true });
    }
    staged.push(join(temp, marker));
    await writeFile(staged.at(-1), JSON.stringify(manifest), { flag: 'wx', flush: true });
    check(await stillCurrent(), 'Save changed while decoding. Waiting for the next stable revision.');
    try {
      await rename(temp, join(versions, id));
    } catch (e) {
      // Re-importing a known revision or racing with the same import is safe only after verification.
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      await verifyFiles(out, manifest);
    }
    await writeFile(next, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', flush: true });
    check((await current(out))?.id === last?.id, 'Output changed concurrently. Retry the sync.');
    await rename(next, join(out, 'snapshot.json'));
    return { status: 'published', manifest };
  } finally {
    // Only remove private staging files created by this invocation.
    await Promise.allSettled([...staged, next].map(p => unlink(p)));
    await rmdir(temp).catch(() => {});
  }
}
