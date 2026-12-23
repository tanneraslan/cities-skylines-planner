// Zoning blocks store raw game XYZ and a unit vector pointing toward the
// fronting road in XZ. The plan is [east, south] and each cell spans 8 m.
export function runCorners(block, run) {
  const { pos: [x, , z], direction: [dx, dz], size: [width, depth] } = block;
  const [row, col, length] = run;
  const corner = (u, v) => {
    const a = (u - width / 2) * 8, b = (v - depth / 2) * 8;
    return [x - dz * a - dx * b, -z - dx * a + dz * b];
  };
  return [corner(col, row), corner(col + length, row),
    corner(col + length, row + 1), corner(col, row + 1)];
}

export function* zoningRuns(zoning) {
  if (!zoning) return;
  const types = new Map(zoning.zones.map(z => [z.id, z]));
  for (const block of zoning.blocks) {
    for (const run of block.runs) {
      yield { points: runCorners(block, run), zone: types.get(run[3]), count: run[2] };
    }
  }
}

// Half-open rectangles give touching runs a single result. With different
// overlapping block orientations, prefer the first stored primary cell.
export function zoneAt(zoning, [east, south]) {
  if (!zoning) return null;
  for (const block of zoning.blocks) {
    const { pos: [x, , z], direction: [dx, dz], size: [width, depth] } = block;
    const d = 8 * (dx * dx + dz * dz);
    const col = Math.floor(width / 2 - (dz * (east - x) + dx * (south + z)) / d);
    const row = Math.floor(depth / 2 + (dz * (south + z) - dx * (east - x)) / d);
    if (col < 0 || col >= width || row < 0 || row >= depth) continue;
    const hit = block.runs.find(([r, first, length]) => r === row && col >= first && col < first + length);
    if (hit) return zoning.zones.find(z => z.id === hit[3]) ?? null;
  }
  return null;
}
