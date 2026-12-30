import { check } from './archive.mjs';

// Empirical ZoneData classification. Custom zone titles need not match their
// simulation category. Some residential categories also permit mixed use.
function zoneKind(category, flags) {
  if (category === 1) return 'residential';
  if (category === 2) return 'commercial';
  if (category === 3) return flags & 8 ? 'office' : 'industrial';
  return 'other';
}

function zoneTypes(archetypes, read, lookup) {
  const zones = new Map();
  for (const ar of archetypes) {
    if (!ar.count || !ar.types.has('Game.Prefabs.ZoneData')) continue;
    const data = read(ar)('Game.Prefabs.ZoneData', 4);
    for (let j = 0; j < ar.count; j++) {
      const id = data.readUInt16LE(j * 4);
      if (!id) continue;
      check(!zones.has(id), 'Duplicate zone index');
      const prefab = lookup.get(ar.base + j);
      zones.set(id, {
        id, prefab: prefab?.name ?? null, originGroup: prefab?.originGroup ?? null,
        kind: zoneKind(data[j * 4 + 2], data[j * 4 + 3]),
      });
    }
  }
  return zones;
}

export function zoningOf(archetypes, read, lookup, unpack) {
  const types = zoneTypes(archetypes, read, lookup);
  const used = new Set(), blocks = [];
  // Keep empty primary cells separately. They describe the game grid but are
  // not a painted zone or evidence that the land is unoccupied.
  let grid = [], gridRuns = 0;
  let count = 0, total = 0, totalRows = 0;
  for (const ar of archetypes) {
    if (!ar.count || !ar.types.has('Game.Zones.Block')) continue;
    totalRows += ar.count;
    check(totalRows <= 500000, 'Too many zoning blocks');
    const get = read(ar);
    const positions = get('Game.Zones.Block', 28);
    const extents = get('Game.Zones.ValidArea', 16);
    const raw = get.raw('Game.Zones.Cell', 36);
    const header = ar.count * 4, size = (raw.length - header) / 6;
    check(Number.isInteger(size) && size >= 0, 'Invalid zoning buffer');
    total += size;
    check(total <= 16000000, 'Too many zoning cells');
    const counts = unpack(raw.subarray(0, header), 4);
    const cells = unpack(raw.subarray(header), 6);
    let cursor = 0;
    for (let j = 0; j < ar.count; j++) {
      const offset = 28 * j;
      const width = positions.readInt32LE(offset + 20), depth = positions.readInt32LE(offset + 24);
      const n = counts.readUInt32LE(4 * j);
      check(width > 0 && width <= 64 && depth > 0 && depth <= 64 && n === width * depth &&
        cursor + n <= size, 'Unexpected zoning dimensions');
      const [left, right, front, back] = [0, 4, 8, 12].map(k => extents.readInt32LE(j * 16 + k));
      check([left, right].every(x => x >= 0 && x <= width) &&
        [front, back].every(y => y >= 0 && y <= depth), 'Invalid zoning extents');
      const runs = [], slots = [];
      for (let row = front; row < back; row++) {
        for (let col = left; col < right; col++) {
          const start = (cursor + row * width + col) * 6;
          const flags = cells.readUInt16LE(start), id = cells.readUInt16LE(start + 2);
          // 0x01 excludes masked cells. 0x02 marks the secondary copy when
          // neighbouring blocks represent the same slot. 0x08 is present on
          // retained cells. Only the painted subset has a nonzero zone ID.
          if (!(flags & 8) || flags & 3) continue;
          if (grid) {
            const span = slots.at(-1);
            if (span && span[0] === row && span[1] + span[2] === col) span[2]++;
            // Skip the optional grid entirely on extremely fragmented saves.
            else if (++gridRuns > 1000000) grid = null;
            else slots.push([row, col, 1]);
          }
          if (!id) continue;
          check(++count <= 1000000, 'Too many painted zoning cells');
          used.add(id);
          const previous = runs.at(-1);
          if (previous && previous[0] === row && previous[3] === id && previous[1] + previous[2] === col) {
            previous[2]++;
          } else runs.push([row, col, 1, id]);
        }
      }
      cursor += n;
      if (!runs.length && !(grid && slots.length)) continue;
      const pos = [0, 4, 8].map(k => positions.readFloatLE(offset + k));
      const direction = [12, 16].map(k => positions.readFloatLE(offset + k));
      const valid = pos.every(v => Number.isFinite(v) && Math.abs(v) <= 65536) &&
        Math.abs(Math.hypot(...direction) - 1) < 0.001;
      if (runs.length) {
        check(valid, 'Invalid zoning transform');
        blocks.push({ pos, direction, size: [width, depth], runs });
      }
      if (valid && grid) grid.push({ pos, direction, size: [width, depth], runs: slots });
    }
    check(cursor === size, 'Extra zoning cell data');
  }
  const zones = [...used].sort((a, b) => a - b).map(id =>
    types.get(id) ?? { id, prefab: null, originGroup: null, kind: 'other' });
  // An explicitly empty grid means every slot was excluded. Missing grid
  // means no block data or an unsupported size, so estimates remain possible.
  return { count, zones, blocks, ...(grid && totalRows ? { grid } : {}) };
}
