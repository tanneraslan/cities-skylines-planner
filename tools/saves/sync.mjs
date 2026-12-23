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

async function findCity(dir, city) {
  const files = [];
  async function scan(path, depth) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const target = join(path, entry.name);
      if (entry.isDirectory() && depth < 3) await scan(target, depth + 1);
      if (!entry.isFile() || !/\.cok$/i.test(entry.name)) continue;
      check(files.length < 10000, 'Too many saves. Narrow the scope with --dir or --file.');
      files.push(await identify(target));
    }
  }
  await scan(dir, 0);
  files.sort((a, b) => b.modifiedMs - a.modifiedMs || a.path.localeCompare(b.path));
  let skipped = 0;
  for (const candidate of files) {
    try {
      if (await readSave(candidate.path, candidate.stamp, city, true)) return { candidate, skipped };
    } catch {
      // An autosave may be incomplete, or a different game asset may also use .cok.
      skipped++;
    }
  }
  throw new Error('No readable .cok matched --city. Check the exact in-game city name and --dir. ' +
    files.length + ' files checked, ' + skipped + ' unreadable.');
}

export async function sync({
  file, dir, city, out, settle = 1200, previous, signal, watch = false, decodeFn,
}) {
  check(!file || !dir, 'Choose either --dir or --file.');
  check(file || city?.trim(), 'Directory sync requires --city with the exact in-game city name.');
  const root = file ? dirname(resolve(file)) : resolve(dir || defaultDir);
  const rel = relative(await resolved(root), await resolved(resolve(out)));
  check(rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel),
    'Choose an output folder outside the game save directory.');
  const { candidate, skipped } = file ? { candidate: await identify(file), skipped: 0 }
    : await findCity(root, city);
  const { path, modifiedMs, stamp: token } = candidate;
  if (previous?.path === path && previous?.stamp === token) return null;
  const stillCurrent = async () => {
    signal?.throwIfAborted();
    return (await identify(path)).stamp === token;
  };
  await wait(settle, undefined, { signal });
  check(await stillCurrent(), 'Save changed during the settling interval. Retry once saving finishes.');
  const save = await readSave(path, token, city);
  check(save, 'Save does not match --city. Check the exact in-game city name.');
  await mkdir(out, { recursive: true });
  const lock = join(out, '.planner-sync.lock');
  const owner = await open(lock, 'wx').catch(e => {
    if (e.code !== 'EEXIST') throw e;
    throw new Error('Another sync owns .planner-sync.lock. See research/save-format.md for recovery.');
  });
  try {
    await owner.writeFile(String(process.pid));
    const result = await publish(out, save, {
      modifiedMs, allowRollback: Boolean(file && !watch), stillCurrent, decodeFn,
    });
    if (result.status === 'published') await prune(out, result.manifest);
    return { ...result, candidate, skipped };
  } finally {
    await owner.close();
    await unlink(lock);
  }
}
