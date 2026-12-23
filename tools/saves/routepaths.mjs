// Optional transport geometry. Parse saved route segments and their actual
// simulated lane references. Never synthesize a link across a missing lane.
const limit = 250000;
const maxGap = 0.01;
const inRange = t => Number.isFinite(t) && t >= 0 && t <= 1;
const requireShape = ok => {
  if (!ok) throw new RangeError('Unsupported transport path encoding');
};

// Each row begins with a u32 count. The low/high nibbles encode start/end
// respectively. 0 and 1 are literals, 2 means an inline little-endian f32.
export function elements(raw, count, remaining = limit) {
  let offset = 0;
  const rows = [];
  const readT = flag => {
    if (flag < 2) return flag;
    requireShape(flag === 2 && offset + 4 <= raw.length);
    const t = raw.readFloatLE(offset);
    offset += 4;
    requireShape(inRange(t));
    return t;
  };
  requireShape(Number.isInteger(count) && count >= 0 && count <= limit && raw.length >= count * 4);
  for (let j = 0; j < count; j++) {
    const size = raw.readUInt32LE(offset);
    offset += 4;
    remaining -= size;
    requireShape(remaining >= 0 && offset + size * 6 <= raw.length);
    const row = [];
    for (let i = 0; i < size; i++) {
      const lane = raw.readUInt32LE(offset);
      offset += 4;
      const flags = raw[offset++];
      const start = readT(flags & 15), end = readT(flags >> 4);
      const tag = raw[offset++];
      requireShape(tag === (i === 0 ? 2 : 0));
      row.push({ lane, start, end });
    }
    rows.push(row);
  }
  requireShape(offset === raw.length);
  return rows;
}

// The exact cubic on [a,b] is determined by the endpoint positions and the
// derivatives scaled by (b-a). This handles reversed lanes without resampling.
export function subcurve(p, a, b) {
  requireShape(inRange(a) && inRange(b));
  const out = [];
  for (let k = 0; k < 3; k++) {
    const x = p[k], y = p[k + 3], z = p[k + 6], w = p[k + 9];
    const at = t => {
      const u = 1 - t;
      return u ** 3 * x + 3 * u * u * t * y + 3 * u * t * t * z + t ** 3 * w;
    };
    const tangent = t => (1 - t) ** 2 * (y - x) + 2 * t * (1 - t) * (z - y) + t * t * (w - z);
    out[k] = at(a);
    out[k + 3] = out[k] + (b - a) * tangent(a);
    out[k + 9] = at(b);
    out[k + 6] = out[k + 9] - (b - a) * tangent(b);
  }
  return out;
}

function targetMatches(items, targets, offset) {
  if (!items.length || !targets) return false;
  const head = items[0], tail = items.at(-1);
  return head.lane === targets.readUInt32LE(offset) && tail.lane === targets.readUInt32LE(offset + 4) &&
    Math.abs(head.start - targets.readFloatLE(offset + 8)) <= 0.001 &&
    Math.abs(tail.end - targets.readFloatLE(offset + 12)) <= 0.001;
}

function laneCurves(archetypes, read, needed) {
  const ids = [...needed].sort((a, b) => a - b);
  const curves = new Map();
  let cursor = 0;
  // The save's archetypes partition entity IDs in ascending order. Load only
  // columns containing referenced lanes, never an all-city lane inventory.
  for (const ar of archetypes) {
    if (cursor >= ids.length) break;
    const first = cursor;
    while (cursor < ids.length && ids[cursor] < ar.base + ar.count) cursor++;
    if (cursor === first || !ar.types.has('Game.Net.Lane') || !ar.types.has('Game.Net.Curve')) continue;
    const bytes = read(ar)('Game.Net.Curve', 48, 12);
    for (let i = first; i < cursor; i++) {
      const offset = (ids[i] - ar.base) * 48;
      if (offset < 0) continue;
      const pts = Array.from({ length: 12 }, (_, k) => bytes.readFloatLE(offset + k * 4));
      if (pts.every((v, k) => Number.isFinite(v) && Math.abs(v) <= (k % 3 === 1 ? 8192 : 65536))) {
        curves.set(ids[i], pts);
      }
    }
  }
  return curves;
}

const joined = (p, q) => Math.hypot(p[9] - q[0], p[10] - q[1], p[11] - q[2]) <= maxGap;

function trace(line, segments, curves) {
  const n = line.waypoints.length;
  if (n < 2 || segments.size !== n) return { pathReason: 'missing-segments' };
  const path = [];
  let first, previous;
  for (let from = 0; from < n; from++) {
    const items = segments.get(from);
    if (!items?.length) return { pathReason: 'missing-segments' };
    const cubics = [];
    for (const { lane, start, end } of items) {
      const raw = curves.get(lane);
      if (!raw) return { pathReason: 'missing-lane' };
      const pts = subcurve(raw, start, end);
      if (previous && !joined(previous, pts)) return { pathReason: 'lane-gap' };
      if (start === end) continue;
      first ??= pts;
      previous = pts;
      cubics.push(pts);
    }
    if (!cubics.length) return { pathReason: 'empty-segment' };
    path.push({ from, to: (from + 1) % n, cubics });
  }
  if (!joined(previous, first)) return { pathReason: 'open-loop' };
  return { path };
}

function recover(lines, archetypes, read) {
  const grouped = new Map(), needed = new Set();
  let remaining = limit, count = 0;
  for (const id of lines.keys()) grouped.set(id, { segments: new Map() });
  for (const ar of archetypes) {
    if (!ar.count || !ar.types.has('Game.Routes.Segment') || !ar.types.has('Game.Common.Owner')) continue;
    count += ar.count;
    requireShape(count <= limit);
    const get = read(ar);
    const owner = get('Game.Common.Owner', 4), seq = get('Game.Routes.Segment', 4);
    if (!ar.types.has('Game.Pathfind.PathElement') || !ar.types.has('Game.Routes.PathTargets')) continue;
    const targets = get('Game.Routes.PathTargets', 16);
    const rows = elements(get.raw('Game.Pathfind.PathElement', 4), ar.count, remaining);
    for (let j = 0; j < rows.length; j++) {
      const items = rows[j];
      remaining -= items.length;
      const group = grouped.get(owner.readUInt32LE(j * 4));
      if (!group) continue; // Includes internal routes with no transport line.
      const index = seq.readUInt32LE(j * 4);
      if (group.segments.has(index)) group.problem = 'duplicate-segment';
      if (!items.length) group.problem = 'missing-path-elements';
      else if (!targetMatches(items, targets, j * 16)) group.problem = 'unverified-targets';
      group.segments.set(index, items);
      for (const item of items) needed.add(item.lane);
    }
  }
  const curves = laneCurves(archetypes, read, needed);
  const paths = new Map();
  for (const [id, line] of lines) {
    const group = grouped.get(id);
    paths.set(id, group.problem ? { pathReason: group.problem } : trace(line, group.segments, curves));
  }
  return paths;
}

export function attachRoutePaths(lines, archetypes, read) {
  if (!lines.size) return;
  let paths;
  try {
    paths = recover(lines, archetypes, read);
  } catch {
    // Unrecognized optional buffer layouts should never discard validated
    // waypoint data or produce a partially decoded transport line.
    for (const line of lines.values()) line.pathReason = 'unsupported-path-buffer';
    return;
  }
  for (const [id, line] of lines) Object.assign(line, paths.get(id));
}
