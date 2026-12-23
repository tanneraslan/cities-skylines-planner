import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readSave, stamp } from '../../tools/saves/archive.mjs';
import { current } from '../../tools/saves/publish.mjs';

// Keep user-supplied names out of terminal controls, shell commands and paths.
export const label = city => city.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?').slice(0, 96);
export const savesDir = join(homedir(), 'AppData', 'LocalLow', 'Colossal Order', 'Cities Skylines II', 'Saves');
export const profile = (root, city) => join(root, 'profiles',
  createHash('sha256').update(city).digest('hex').slice(0, 24));

export async function stored(home) {
  try {
    const m = await current(join(home, 'city'));
    if (!m) return null;
    if (typeof m.cityName !== 'string' || !m.cityName.trim()) throw Error();
    return { home, city: m.cityName, modified: m.modifiedMs, saved: true };
  } catch {
    return { home, broken: true };
  }
}

// Read only ZIP metadata until the player chooses an entry. Mirror save scanner limits.
export async function recent(dir = savesDir) {
  const items = new Map();
  let scanned = 0, skipped = 0;
  async function visit(folder, depth) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (scanned >= 10000) break;
      const path = join(folder, entry.name);
      if (entry.isDirectory() && depth < 3) await visit(path, depth + 1);
      if (!entry.isFile() || !/\.cok$/i.test(entry.name)) continue;
      scanned++;
      try {
        const info = await lstat(path);
        if (!info.isFile()) continue;
        const { cityName } = await readSave(path, stamp(info), undefined, true);
        if (!items.has(cityName) || items.get(cityName) < info.mtimeMs) items.set(cityName, info.mtimeMs);
      } catch { skipped++; }
    }
  }
  try { await visit(dir, 0); } catch { skipped++; }
  return { items, skipped, truncated: scanned === 10000 };
}

export async function choices(root, primary, dir = savesDir) {
  const { items, skipped, truncated } = await recent(dir);
  const options = new Map();
  if (primary?.city) options.set(primary.city, primary);
  const profiles = join(root, 'profiles');
  for (const path of await readdir(profiles, { withFileTypes: true }).catch(() => [])) {
    if (!path.isDirectory() || !/^[a-f0-9]{24}$/.test(path.name)) continue;
    const item = await stored(join(profiles, path.name));
    if (item?.city && item.home === profile(root, item.city) && !options.has(item.city)) {
      options.set(item.city, item);
    }
  }
  for (const [city, modified] of items) {
    const opt = options.get(city) ?? { city, home: primary ? profile(root, city) : root };
    options.set(city, { ...opt, modified, local: true });
  }
  const list = [...options.values()].sort((a, b) => b.modified - a.modified || a.city.localeCompare(b.city));
  return { list, skipped, truncated };
}
