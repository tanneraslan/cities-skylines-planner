import { check } from './archive.mjs';

// Classify physical longitudinal lanes only. A parking lane, junction connector
// or painted bike marking alone does not demonstrate a usable cycle lane.
export function laneModes(archetypes, read, lookup) {
  const modes = new Map();
  for (const ar of archetypes) {
    const has = t => ar.types.has('Game.Net.' + t);
    if (!ar.count || !has('Lane') || !has('EdgeLane') || has('NodeLane') ||
        !ar.types.has('Game.Common.Owner') || !ar.types.has('Game.Prefabs.PrefabRef')) continue;
    const walk = has('PedestrianLane');
    const car = has('CarLane');
    if (!walk && !car) continue;
    const get = read(ar);
    const owners = get('Game.Common.Owner', 4);
    const refs = get('Game.Prefabs.PrefabRef', 4, 4);
    for (let i = 0; i < ar.count; i++) {
      const prefab = lookup.get(refs.readUInt32LE(i * 4));
      if (!prefab || !['NetLanePrefab', 'NetLaneGeometryPrefab'].includes(prefab.type)) continue;
      const pedestrian = walk && /^(?:Tiled )?Pedestrian (?:Pavement |Fishing )?Lane \d/.test(prefab.name);
      const cycle = car && /^Bicycle (?:Path|Drive) Lane \d/.test(prefab.name);
      if (!pedestrian && !cycle) continue;
      const owner = owners.readUInt32LE(i * 4);
      let entry = modes.get(owner);
      if (!entry) {
        check(modes.size < 1000000, 'Too many lane owners');
        modes.set(owner, entry = { walk: false, cycle: false });
      }
      if (pedestrian) entry.walk = true;
      if (cycle) entry.cycle = true;
    }
  }
  return modes;
}

export function pathKind(prefab, lanes) {
  if (!lanes || prefab?.type !== 'PathwayPrefab' || !/Path|Bridge/i.test(prefab.name) ||
      /Invisible|Quay|Pier|Harbor|Marina/i.test(prefab.name)) return null;
  return lanes.walk ? (lanes.cycle ? 'shared' : 'walk') : (lanes.cycle ? 'cycle' : null);
}

export function roadModes(prefab, lanes) {
  const flags = {};
  if (lanes?.cycle) flags.cycle = true;
  if (lanes?.walk && prefab?.type === 'RoadPrefab' && /^Pedestrian Street(?: Small)?$/.test(prefab.name)) {
    flags.pedestrian = true;
  }
  return flags;
}
