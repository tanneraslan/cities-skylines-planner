import { zstdDecompressSync } from 'node:zlib';
import { check } from './archive.mjs';
import { placesOf, linesOf, serviceCoverage } from './locations.mjs';
import { laneModes, pathKind, roadModes } from './paths.mjs';
import { zoningOf } from './landuse.mjs';
import { utilityTemplate, utilityEdge } from './utilities.mjs';

// CS II's serialization is an observed binary layout, not a supported public API.
// Keep bounds strict. A rejected revision must leave the last good snapshot intact.
const word = (buf, offset) => buf.readUInt32LE(offset);
const MiB = 1024 ** 2;

export function splitBlocks(save) {
  const blocks = [];
  let offset = word(save, 0) + 4;
  check(offset < save.length, 'Malformed save preamble');
  let total = 0;
  while (offset < save.length) {
    const size = word(save, offset);
    const packed = word(save, offset + 4);
    offset += 8;
    total += size;
    check(size <= 256 * MiB && total <= 2 ** 32 && offset + packed <= save.length &&
      blocks.length < 100000, 'Invalid or oversized block directory');
    check(size === 0 ? packed === 0 : packed >= 4 && word(save, offset) === 0xfd2fb528,
      'Unexpected compression or incomplete save block');
    const slice = save.subarray(offset, offset + packed);
    blocks.push(() => {
      if (!size) return Buffer.alloc(0);
      const bytes = zstdDecompressSync(slice, { maxOutputLength: size });
      check(bytes.length === size, 'Unexpected decompressed size');
      return bytes;
    });
    offset += packed;
  }
  check(blocks.length >= 3, 'Missing component tables');
  return blocks;
}

function fields(bytes, counted = false) {
  const out = [];
  let i = counted ? 4 : 0;
  while (i < bytes.length) {
    const length = word(bytes, i);
    i += 4;
    check(i + length <= bytes.length && out.length < 100000, 'Invalid serialized field');
    out.push(bytes.subarray(i, i + length));
    i += length;
  }
  check(!counted || out.length === word(bytes, 0), 'Table length mismatch');
  return out;
}

function name(entry, offset) {
  check(word(entry, offset) + offset + 4 === entry.length, 'Unknown component schema');
  return entry.toString('utf8', offset + 4).split(',', 1)[0];
}

function tables(blocks) {
  const components = fields(blocks[0](), true).map(e => ({ name: name(e, 1), flags: e[0] }));
  const systems = fields(blocks[1](), true).map(e => name(e, 0));
  let entityBase = 0;
  const archetypes = fields(blocks[2](), true).map((row, i) => {
    const count = word(row, 0);
    const length = word(row, 4);
    check(length * 4 + 8 === row.length && count <= 10000000, 'Invalid archetype layout');
    const types = new Set();
    const columns = new Map();
    for (let j = 0; j < length; j++) {
      const type = components[word(row, 8 + j * 4)];
      check(type != null, 'Unknown component index');
      types.add(type.name);
      // Tag-only components have no frame. Fixed and buffer components use bits 1 and 2.
      if (type.flags & 6) columns.set(type.name, { index: columns.size, flags: type.flags });
    }
    const base = entityBase;
    entityBase += count;
    check(entityBase <= 30000000, 'Too many entities');
    return { count, base, types, columns, row: 3 + i };
  });
  check(blocks.length === 3 + archetypes.length + systems.length, 'Unknown system layout');
  function system(type) {
    const index = systems.indexOf(type);
    check(index >= 0, 'Missing system ' + type);
    return blocks[3 + archetypes.length + index]();
  }
  return { archetypes, system };
}

// Serialized deltas run across byte-plane boundaries. Deinterleave after integration.
export function unpack(raw, stride) {
  check(stride > 0 && raw.length % stride === 0, 'Misaligned byte planes');
  const out = Buffer.allocUnsafe(raw.length);
  const n = raw.length / stride;
  let last = 0;
  for (let j = 0; j < stride; j++) {
    for (let i = 0; i < n; i++) {
      last = (last + raw[j * n + i]) & 255;
      out[i * stride + j] = last;
    }
  }
  return out;
}

// Packed dynamic buffers use a table of row lengths, then one contiguous
// sequence of nodes. Both are byte-plane encoded. The node's fourth float is
// metadata (often a sentinel) and must never be interpreted as elevation.
export function districtPolygons(archetypes, blocks) {
  const districts = [];
  let total = 0;
  for (const ar of archetypes) {
    if (!ar.count || !ar.types.has('Game.Areas.District')) continue;
    const column = ar.columns.get('Game.Areas.Node');
    check(ar.types.has('Game.Areas.Area') && column?.flags === 36 &&
      ar.count + districts.length <= 25000, 'Unsupported district node layout');
    const raw = fields(blocks[ar.row]())[column.index];
    const header = ar.count * 4;
    check(raw?.length >= header && (raw.length - header) % 16 === 0, 'Invalid district node buffer');
    const size = (raw.length - header) / 16;
    total += size;
    check(total <= 1000000, 'Too many district vertices');
    const lengths = unpack(raw.subarray(0, header), 4);
    const nodes = unpack(raw.subarray(header), 16);
    let cursor = 0;
    for (let j = 0; j < ar.count; j++) {
      const count = word(lengths, j * 4);
      check(count >= 3 && cursor + count <= size, 'Invalid district vertex count');
      const points = Array.from({ length: count }, () => {
        const offset = 16 * cursor++;
        const point = [0, 4, 8].map(delta => nodes.readFloatLE(offset + delta));
        check(point.every((v, k) => Number.isFinite(v) && Math.abs(v) <= (k === 1 ? 8192 : 7169)),
          'Invalid district coordinate');
        return point;
      });
      const area2 = points.reduce((sum, p, i) => {
        const q = points[(i + 1) % points.length];
        return sum + p[0] * q[2] - q[0] * p[2];
      }, 0);
      check(Math.abs(area2) > 0, 'Degenerate district polygon');
      districts.push({ id: 'district-' + (ar.base + j), points });
    }
    check(cursor === size, 'Unexpected district node data');
  }
  return districts;
}

function columns(ar, blocks, parts = fields(blocks[ar.row]())) {
  const read = (type, width, stride = 0) => {
    const column = ar.columns.get(type);
    check(column != null, 'Missing ' + type + ' field');
    const part = parts[column.index];
    check(part?.length === width * ar.count && Boolean(column.flags & 32) === (stride > 0),
      'Unsupported ' + type + ' representation');
    return stride ? unpack(part, stride) : part;
  };
  read.raw = (type, flags) => {
    const column = ar.columns.get(type);
    check(column?.flags === flags && parts[column.index], 'Unsupported ' + type + ' buffer');
    return parts[column.index];
  };
  return read;
}

export function registry(p) {
  const count = word(p, 4) + word(p, 8);
  check(word(p, 0) === p.length - 4 && count <= 500000, 'Invalid prefab table');
  // UTF-8 payload, but strings are prefixed with their .NET UTF-16 unit count.
  let offset = 12;
  function readName() {
    let units = word(p, offset);
    check(units <= 16384, 'Oversized prefab name');
    offset += 4;
    const start = offset;
    while (units > 0) {
      check(offset < p.length, 'Truncated prefab name');
      const b = p[offset];
      units -= b < 240 ? 1 : 2;
      offset += b < 128 ? 1 : b < 224 ? 2 : b < 240 ? 3 : 4;
    }
    check(units === 0 && offset <= p.length, 'Malformed prefab name');
    return new TextDecoder('utf-8', { fatal: true }).decode(p.subarray(start, offset));
  }
  const result = [];
  // Opaque origin tokens are used transiently only for equality within this
  // registry. Ordinals reveal no persistent token and reset with each save.
  const groups = new Map();
  for (let i = 0; i < count; i++) {
    const type = readName(), name = readName();
    check(offset + 16 <= p.length, 'Truncated prefab metadata');
    const token = p.subarray(offset, offset + 16);
    let originGroup = null;
    if (token.some(b => b !== 0)) {
      const key = token.toString('hex');
      if (!groups.has(key)) groups.set(key, groups.size + 1);
      originGroup = groups.get(key);
    }
    result.push({ type, name, originGroup });
    offset += 16;
  }
  check(offset === p.length, 'Unknown prefab registry layout');
  return result;
}

function networkData(blocks, archetypes, system) {
  const prefabs = registry(system('Game.Prefabs.PrefabSystem'));
  const lookup = new Map();
  const utilityTemplates = new Map();
  for (const ar of archetypes) {
    if (!ar.count || !ar.types.has('Game.Prefabs.PrefabData')) continue;
    const indices = columns(ar, blocks)('Game.Prefabs.PrefabData', 4);
    for (let j = 0; j < ar.count; j++) {
      const prefab = prefabs[word(indices, j * 4)];
      if (prefab) lookup.set(ar.base + j, prefab);
      const template = utilityTemplate(prefab, ar.types);
      if (template) utilityTemplates.set(ar.base + j, template);
    }
  }
  const read = ar => columns(ar, blocks);
  const modes = laneModes(archetypes, read, lookup);
  const network = [], waterways = [], paths = [], utilities = [];
  let unresolved = 0;
  for (const ar of archetypes) {
    const has = type => ar.types.has('Game.Net.' + type);
    if (!ar.count || !has('Edge') || !has('Curve')) continue;
    const kind = has('TrainTrack') ? 'rails' : has('Road') ? 'roads' : has('Waterway') ? 'waterways' : null;
    // Freestanding paths and utility lines require explicit prefab evidence.
    if (!kind && (has('Marker') || ar.types.has('Game.Common.Owner') ||
      !ar.types.has('Game.Prefabs.PrefabRef') || (!modes.size && !utilityTemplates.size))) continue;
    const parts = fields(blocks[ar.row]());
    const get = columns(ar, blocks, parts);
    const refs = get('Game.Prefabs.PrefabRef', 4, 4);
    if (!kind) {
      let candidate = false;
      for (let j = 0; j < ar.count && !candidate; j++) {
        const ref = word(refs, j * 4);
        candidate = Boolean(utilityEdge(utilityTemplates.get(ref), ar.types) ||
          pathKind(lookup.get(ref), modes.get(ar.base + j)));
      }
      if (!candidate) continue;
    }
    const nodes = get('Game.Net.Edge', 8);
    const curves = get('Game.Net.Curve', 48, 12);
    check(ar.count + network.length + waterways.length + paths.length + utilities.length <= 500000, 'Too many edges');
    const scores = kind === 'roads' && serviceCoverage(ar, parts);
    for (let j = 0; j < ar.count; j++) {
      const ref = word(refs, 4 * j), prefab = lookup.get(ref);
      const lanes = modes.get(ar.base + j);
      const utility = kind ? null : utilityEdge(utilityTemplates.get(ref), ar.types);
      const resolvedKind = kind ?? utility?.kind ?? pathKind(prefab, lanes);
      if (!resolvedKind) continue;
      const pts = Array.from({ length: 12 }, (_, k) => curves.readFloatLE(j * 48 + k * 4));
      check(pts.every((v, k) => Number.isFinite(v) && Math.abs(v) <= (k % 3 === 1 ? 8192 : 65536)),
        'Invalid network control point');
      if (!prefab) unresolved++;
      const record = {
        kind: resolvedKind, pts, nodes: [word(nodes, j * 8), word(nodes, j * 8 + 4)],
        prefab: prefab?.name ?? null, prefabType: prefab?.type ?? null,
      };
      if (utility) {
        utilities.push({ id: 'utility-' + (ar.base + j), ...record, ...utility });
        continue;
      }
      if (!kind) {
        paths.push(record);
        continue;
      }
      record.tram = has('TramTrack');
      if (kind === 'roads') Object.assign(record, roadModes(prefab, lanes));
      if (scores) record.coverage = scores[j];
      (kind === 'waterways' ? waterways : network).push(record);
    }
  }
  const districts = districtPolygons(archetypes, blocks);
  const locations = placesOf(archetypes, read, lookup, new Set(districts.map(d => d.id)));
  const lines = linesOf(archetypes, read, lookup, locations);
  const zoning = zoningOf(archetypes, read, lookup, unpack);
  return { network, waterways, prefabs, unresolved, places: locations.places, lines, districts, paths, zoning, utilities };
}

function terrainData(raw) {
  const n = word(raw, 4);
  check(n === 4096 && word(raw, 8) === n && raw.length === n * n * 4 + 68 &&
    word(raw, 0) === raw.length - 4, 'Unsupported terrain format');
  const offset = 12 + 2 * n * n;
  check(word(raw, offset) === n && word(raw, offset + 4) === n, 'Unknown playable terrain dimensions');
  const [minX, minZ, width, height] = Array.from({ length: 4 },
    (_, i) => raw.readFloatLE(raw.length - 40 + i * 4));
  check(minX === -7168 && minZ === -7168 && width === 14336 && height === 14336,
    'Unsupported playable bounds. Extended map sizes require a new decoder.');
  return {
    bounds: { minX, minZ, maxX: minX + width, maxZ: minZ + height },
    terrain: unpack(raw.subarray(offset + 8, offset + 8 + 2 * n * n), 2),
  };
}

function waterData(raw) {
  const n = word(raw, 20);
  check(n === 2048 && word(raw, 24) === n && raw.length === n * n * 20 + 46 &&
    word(raw, 0) === raw.length - 4, 'Unsupported water format');
  const seaLevel = raw.readFloatLE(28 + n * n * 16);
  check(Number.isFinite(seaLevel) && Math.abs(seaLevel) <= 8192, 'Invalid sea level');
  const water = unpack(raw.subarray(28, 28 + n * n * 4), 4);
  for (let i = 0; i < water.length; i += 4) {
    const depth = water.readFloatLE(i);
    if (!Number.isFinite(depth) || depth > 8192) throw new Error('Invalid water depth');
    if (depth < 0) water.writeFloatLE(0, i);
  }
  return { water, seaLevel };
}

export function decode(save) {
  const blocks = splitBlocks(save);
  const { archetypes, system } = tables(blocks);
  return {
    ...networkData(blocks, archetypes, system),
    ...terrainData(system('Game.Simulation.TerrainSystem')),
    ...waterData(system('Game.Simulation.WaterSystem')),
  };
}
