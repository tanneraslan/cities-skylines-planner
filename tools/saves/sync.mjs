import { lstat, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { check, readSave, stamp } from './archive.mjs';
import { publish, prune } from './publish.mjs';

const defaultDir = join(homedir(), 'AppData', 'LocalLow', 'Colossal Order', 'Cities Skylines II', 'Saves');

async function resolved(path) {
  try {
    return await realpath(path);
  } catch (e) {
    if (e.code !== 'ENOENT' || dirname(path) === path) throw e;
    return resolve(await resolved(dirname(path)), relative(dirname(path), path));
  }
}

async function identify(path) {
  const info = await lstat(path);
  check(info.isFile() && /\.cok$/i.test(path), 'Expected a regular .cok save file.');
  return { path, modifiedMs: info.mtimeMs, stamp: stamp(info) };
}

function unchanged(previous, candidate, city) {
  return previous?.path === candidate.path && previous.stamp === candidate.stamp && previous.city === city;
}

async function findCity(dir, city, { previous, settle, signal, watch, read }) {
  const files = [];
  async function scan(path, depth) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      signal?.throwIfAborted();
      const target = join(path, entry.name);
      if (entry.isDirectory() && depth < 3) await scan(target, depth + 1);
      if (!entry.isFile() || !/\.cok$/i.test(entry.name)) continue;
      check(files.length < 10000, 'Too many saves. Narrow the scope with --dir or --file.');
      files.push(await identify(target));
    }
  }
  await scan(dir, 0);
  files.sort((a, b) => b.modifiedMs - a.modifiedMs || a.path.localeCompare(b.path));
  let skipped = 0, settled = false;
  for (const candidate of files) {
    signal?.throwIfAborted();
    if (unchanged(previous, candidate, city)) return { candidate, skipped };
    // The scan collected all stamps before this wait. Check each one again
    // before opening even the ZIP directory. A rotating save may disappear.
    if (watch && !settled) {
      await wait(settle, undefined, { signal });
      settled = true;
    }
    try {
      if (watch && (await identify(candidate.path)).stamp !== candidate.stamp) { skipped++; continue; }
      signal?.throwIfAborted();
      if (await read(candidate.path, candidate.stamp, city, true)) return { candidate, skipped };
    } catch {
      signal?.throwIfAborted();
      // An autosave may be incomplete, or a different game asset may also use .cok.
      skipped++;
    }
  }
  throw new Error('No readable .cok matched --city. Check the exact in-game city name and --dir. ' +
    files.length + ' files checked, ' + skipped + ' unreadable.');
}

export async function sync({
  file, dir, city, out, settle = 1200, previous, signal, watch = false, decodeFn, read = readSave,
}) {
  signal?.throwIfAborted();
  check(!file || !dir, 'Choose either --dir or --file.');
  check(file || city?.trim(), 'Directory sync requires --city with the exact in-game city name.');
  const root = file ? dirname(resolve(file)) : resolve(dir || defaultDir);
  const rel = relative(await resolved(root), await resolved(resolve(out)));
  check(rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel),
    'Choose an output folder outside the game save directory.');
  const { candidate, skipped } = file ? { candidate: await identify(file), skipped: 0 }
    : await findCity(root, city, { previous, settle, signal, watch, read });
  const { path, modifiedMs, stamp: token } = candidate;
  if (unchanged(previous, candidate, city)) return null;
  const stillCurrent = async () => {
    signal?.throwIfAborted();
    return (await identify(path)).stamp === token;
  };
  if (file || !watch) await wait(settle, undefined, { signal });
  check(await stillCurrent(), 'Save changed during the settling interval. Retry once saving finishes.');
  const save = await read(path, token, city);
  signal?.throwIfAborted();
  check(save, 'Save does not match --city. Check the exact in-game city name.');
  await mkdir(out, { recursive: true });
  const lock = join(out, '.planner-sync.lock');
  const owner = await open(lock, 'wx').catch(e => {
    if (e.code !== 'EEXIST') throw e;
    throw new Error('Another sync owns .planner-sync.lock. See research/save-format.md for recovery.');
  });
  try {
    await owner.writeFile(String(process.pid));
    signal?.throwIfAborted();
    const result = await publish(out, save, {
      modifiedMs, allowRollback: Boolean(file && !watch), stillCurrent, decodeFn,
    });
    if (result.status === 'published') await prune(out, result.manifest);
    return { ...result, candidate: { ...candidate, city }, skipped };
  } finally {
    await owner.close();
    await unlink(lock);
  }
}
