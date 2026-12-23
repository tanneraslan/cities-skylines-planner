# TAN-29 · Saved zoning and utility survey

## What the zoning layer represents

The planner can display painted cells from the saved zoning grid. A player can place a building directly, leave a painted cell vacant, or install a custom zone with a surprising title. Compare the saved zoning with [building locations](save-coverage.md) and planner proposals as three distinct layers. An empty zoning layer does not establish the absence of development.

The rail-planning map had zero qualifying painted cells in the verified save. The output file was present and empty as expected. An older snapshot without the optional member has **unknown** zoning. Reimporting the same source with the new decoder creates a distinct immutable revision.

## Contract

`manifest.zoning` contains `{count,path,bytes,sha256}`. Resolve the path against the directory containing the snapshot manifest. As elsewhere, the game uses X east, Y elevation and Z north. The [shared geometry helpers](../src/zoning.mjs) convert these into the plan's east/south metre coordinates.

| JSON field | Meaning |
| --- | --- |
| `count` | Number of painted primary cells, identical to the manifest count |
| `zones` | Used zone types sorted by snapshot-local ID. Each has `id, prefab, kind, originGroup` |
| `blocks` | Blocks containing at least one retained cell. Each has `pos, direction, size, runs` |
| `pos` | Block centre as raw game XYZ. The elevation is a block reference, not a terrain height for every cell |
| `direction` | Horizontal unit vector `[dx,dz]` toward the fronting road |
| `size` | Width and depth in cells |
| `runs` | Consecutive equal cells in a row, each stored as `[row,firstColumn,length,zoneId]` |

Zone and origin IDs must be resolved against the same snapshot. `kind` is a broad display group. Observed categories map to residential, commercial and industrial. The industrial group with flag bit 8 set maps to office. Mixed-use residential templates remain in residential. Unknown types become other. An unresolved prefab carries a null name. No use restrictions or density calculations are inferred from a display title.

### For the map and MCP

- `runCorners(block, run)` returns four plan points. Close the polygon when drawing.
- `zoningRuns(zoning)` yields `{points,zone,count}` once per contiguous row segment. This avoids a polygon per cell. Use the zone's `kind` for color and `prefab` for the detailed label.
- `zoneAt(zoning, [east,south])` returns the zone record at that point or null. It uses the inverse transform with half-open bounds. At an unusual overlap the first retained primary cell wins. For continuous pointer movement on much larger cities, consider indexing the blocks spatially.
- Each cell spans 8 × 8 m. A simple grid-area total is `count × 64` m². This estimate excludes unpainted land and roads. It cannot substitute for parcel area, lot ownership, building occupancy or a zoning ordinance.

## Decoder observations

[landuse.mjs](../tools/saves/landuse.mjs) reads four-byte `Game.Prefabs.ZoneData` entries. The first unsigned 16-bit number identifies the zone within this save. The last two bytes supply its category and flags. The prefab is resolved through the corresponding entity in the existing lookup. Index zero is unpainted.

Each `Game.Zones.Block` record uses 28 bytes for the XYZ centre, direction pair and two signed 32-bit dimensions. The 16-byte `Game.Zones.ValidArea` contains the lower and exclusive upper limits of columns and rows. An inverted interval can describe an empty block. The packed `Game.Zones.Cell` field starts with a 32-bit cell count per block and continues with six bytes per cell in row-major order. Restore these sections separately using the same byte-plane decoder as other save components.

The first two unsigned 16-bit values in each cell carry flags and the zone ID. The final two bytes are intentionally left uninterpreted. In the observed layouts we retain nonzero zones inside the valid extents with bit 0x08 set and both bits 0x01 and 0x02 clear. This removes masked and duplicate representations. These are empirical filters, not official flag names. The reader checks counts, dimensional consistency, finite transforms and near-unit directions. It rejects malformed batches before publication.

To transform any continuous grid corner, take its column and row offsets from the block centre in metres, called `a` and `b`. Its raw horizontal position is `[x − dz·a − dx·b, z + dx·a − dz·b]`. Negate the resulting Z once to obtain screen-oriented plan coordinates. Row zero faces the road. Cell centres use half-cell offsets.

## Validation

The local survey used 36 compatible populated save files, including successive revisions. Counts below include repeated features across revisions. Neither game saves nor identifiable maps are part of these notes.

| Check | Result |
| --- | ---: |
| Revisions with no retained painted cells | 4 |
| Primary painted cells | 160,632 |
| Consolidated row segments | 31,662 |
| Zone IDs without a matching prefab | 0 |
| Secondary cell representations checked against primary geometry | 96,284 |
| Secondary cells with a missing, ambiguous or conflicting match | 0 |
| Largest primary-to-secondary centre separation | 0.341 m or less |
| Sampled row centres returning the expected zone | 2,435 of 2,435 |

For the duplicate test, project the flagged secondary cells separately and search for primary centres within 1.5 m using a spatial grid. Every secondary cell matched a single primary carrying the same zone ID. Reversing an axis in a control save produced conflicting overlaps. Comparing the block-to-road direction with road endpoints also put the road in front of the block. All exported rectangles passed an area check within 0.1% of the expected cell count times 64 m².

The observed category totals were 72,329 residential, 25,624 commercial, 36,472 industrial and 26,207 office cells. These support consistency of the decoded layout in this sample. More builds and modded zoning types need separate checks. The [synthetic tests](../tools/saves/landuse.test.mjs) cover row splits, hidden and secondary cells, cropped extents, arbitrary rotations, unknown zones, invalid data and inverse hit tests.

## Utility survey

The same local saves contained `Game.Net.Edge` and `Game.Net.Curve` records resolving to `PowerLinePrefab` and `PipelinePrefab`. The rail-planning save had 131 high-voltage line segments and 545 combined small pipe segments. Another import exposed underground high- and low-voltage cables, overhead lines, combined pipes and water pipes.

These observations support a future separate line layer with the same cubic XYZ controls and node references as roads. A road carrying connection components alone is insufficient evidence of a distinct standalone utility edge. Before enabling the layer, validate coordinate alignment, ownership and duplication with infrastructure embedded in roads. Flow direction, pressure, capacity, outage status and the area served require further evidence. This change exports zoning only.
