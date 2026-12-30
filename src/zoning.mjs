// Use the full right of way for estimated cells and parcel clearance. A
// map's schematic ink width (which changes with zoom) is not the curb.
export function networkHalfWidth(edge){
  if(Number.isFinite(edge.width)&&edge.width>0)return edge.width/2
  if(edge.kind==='rails')return 5
  const name=edge.prefab??''
  const lanes=Number(/(\d+)\s*[- ]?lanes?\b/i.exec(name)?.[1]||0)
  if(/large/i.test(name)||lanes>=6)return 16
  if(/medium|avenue|boulevard/i.test(name)||lanes>=4)return 12
  if(/alley|gravel|dirt|narrow/i.test(name)||lanes===1)return 4
  return 8
}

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
function slotAt(blocks, [east, south]) {
  for (const block of blocks ?? []) {
    const { pos: [x, , z], direction: [dx, dz], size: [width, depth] } = block;
    const d = 8 * (dx * dx + dz * dz);
    const col = Math.floor(width / 2 - (dz * (east - x) + dx * (south + z)) / d);
    const row = Math.floor(depth / 2 + (dz * (south + z) - dx * (east - x)) / d);
    if (col < 0 || col >= width || row < 0 || row >= depth) continue;
    const hit = block.runs.find(([r, first, length]) => r === row && col >= first && col < first + length);
    if (hit) return { block, row, col, hit };
  }
  return null;
}

export function zoneAt(zoning, point) {
  const slot = slotAt(zoning?.blocks, point);
  return slot ? zoning.zones.find(z => z.id === slot.hit[3]) ?? null : null;
}

// The front is the first edge. Unpainted primary cells provide geometry,
// not evidence of vacant land, road access, or permission to build.
export function gridCellAt(zoning, point) {
  const slot = slotAt(zoning?.grid, point);
  if (!slot) return null;
  const { block, row, col } = slot;
  return { points: runCorners(block, [row, col, 1]), depthFromStreet: row + 1 };
}

export function* gridRuns(zoning) {
  for (const block of zoning?.grid ?? []) {
    for (const run of block.runs) {
      yield { points: runCorners(block, run), count: run[2], depthFromStreet: run[0] + 1 };
    }
  }
}
