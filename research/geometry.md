# Planning geometry

The [ES module](../src/geometry/index.mjs) runs in the browser and Node without dependencies. Run `node --test src/geometry/geometry.test.mjs` from the repository root. The examples below use synthetic coordinates and round display values. Keep full precision in stored features.

## Coordinate contract

- A plan point is `[east, south]` in metres relative to the game origin. For a game position `[X, Y, Z]` use `[X, -Z]` in plan and `Y` for height. Only `analyzeDesign` takes 3D controls, ordered `[east, south, height]`.
- A cubic contains four ordered controls `[start, outgoingHandle, incomingHandle, end]`. A chain is an array of cubics. Consecutive end and start positions must coincide within 0.001 m. A join between two pieces of the same chain is an editing knot. Represent network junctions separately.
- Distances, radii, lengths, terrain heights, depths and spacing use metres. Length is measured horizontally. Grades are percentages. A value of `1` means 1 m of rise per 100 m of horizontal travel. Positive grade follows increasing height in drawing order.
- Functions return new geometry. Retain the raw stroke and the reference snapshot ID for undo and later re-fitting. Keep target IDs stable and unique. Splitting a reference for analysis has no effect on the save.

## Try a proposed siding

```js
import { fitStroke, snapAndSplit, analyzeRoute } from './src/geometry/index.mjs'

const trunk = {
  id: 'main', kind: 'rail', level: 0,
  cubics: [[[0, 0], [0, 100], [100, 100], [100, 0]]]
}
const raw = [[50, 81], [50, 125]]
const branch = snapAndSplit(fitStroke(raw), [trunk], {
  radius: 8, kind: 'rail', level: 0
})
const route = analyzeRoute(branch.cubics, {
  step: 2, mode: 'ground', maxGrade: 1,
  elevation: (x, y) => 185 - (y - 75) * 0.02,
  water: (x, y) => y >= 90 && y < 110 ? 2 : 0
})
```

The start moves 6 m to the midpoint of the curved main. The other end stays open. The proposal includes two replacement chains for the main. The reference stays intact. A rounded summary of the two results follows.

```json
{
  "snaps": [
    {"id":"main","point":[50,75],"distance":6,"index":0,"t":0.5,"endpoint":null},
    null
  ],
  "length": 50,
  "maxGrade": 2,
  "maxGroundGrade": 2,
  "waterLength": 20,
  "issueCodes": ["water", "grade"]
}
```

This is a geometric tee. A rail switch still needs a suitable tangent and turnout length. The example has a perpendicular approach, so an editor should redraw the lead before accepting it. Re-run the checks after every handle edit.

## Curves, joins and review

| Call | Behaviour |
| --- | --- |
| `fitStroke(points, {tolerance: 2.5, closed: false})` | Removes duplicate neighbours, simplifies with half the tolerance, then limits the smoothing handles with the remaining half. Returns cubics. A near reversal stays sharp. Use zero tolerance to keep the polyline shape. A closed ring needs three non-collinear points. |
| `measureChain(chain)`, `sampleChain(chain, step = 5)` | Adaptive chord approximation yields length and points spaced up to about `step` apart, including every knot. |
| `pointOnCubic(curve, t)`, `splitCubic(curve, t)`, `splitChain(chain, index, t)` | Evaluate or divide at a parameter in [0, 1]. De Casteljau subdivision preserves the shape. At an outer endpoint `splitChain` returns one empty side. |
| `nearestOnChain(chain, point)` | Evaluates endpoints, knots and stationary distances on the actual curves. Returns `{point, distance, index, t, endpoint}` or `null` on an empty chain. The parameter `t` is local to the zero-based cubic index. |
| `snapEndpoints(chain, targets, options)` | Returns `{cubics, snaps}`. Each entry of `[startHit, endHit]` is null or a nearest result with a target `id`. The hit's `endpoint` names the target end or is null for a tee. |
| `snapAndSplit(chain, targets, options)` | Adds `splits: [{id, chains}]` in target traversal order for interior hits. Two hits on the same piece work together. Store `{id,index,t}` plus the reference revision for a virtual junction on a fixed base. |
| `auditNetwork(routes, {radius: 12, epsilon: 0.05, reportOpen: false})` | Returns issues for empty routes, possible endpoint gaps, pending tees and optionally open ends. A compatible end within epsilon counts as joined. Set `openEnds: ['start', 'end']` as appropriate for deliberate termini. |

Each target or audit route has `{id, cubics, kind?, level?}`. Supply matching `kind` and `level` on both sides when separating networks. Missing values act as wildcards. Use explicit levels for overpasses and prefilter uncertain references. The geometry module does not infer crossing levels from the map.

Snap options are `{radius: 12, mode: 'both', sourceId?, kind?, level?}`. The modes `'endpoints'` and `'interior'` restrict candidates. Use `sourceId` to exclude the original feature. An endpoint wins a distance tie. Snapping translates the adjacent handle and limits reversals on previously forward pieces. A move through the next knot is discarded. An open stroke cannot snap both ends to the same point. Interior crossings between passing routes remain separate. The audit inspects endpoints only and does not create junctions.

## Terrain and water checks

`analyzeRoute(chain, options)` returns `{length, maxGrade, maxGroundGrade, waterLength, issues, profile}`. Set `step` to a positive sampling interval, default 5. Use a tighter interval near short canals and sharp embankments. The threshold `maxGrade` defaults to 1%. This is a configurable planning preference.

- `elevation(x, y)` returns ground height. `water(x, y)` returns depth or a boolean mask. Depth above `waterThreshold` (default 0.1) counts as wet. `waterLength` estimates the length across sampled wet intervals, splitting intervals at wet/dry transitions halfway.
- `mode` is `'ground'`, `'bridge'` or `'tunnel'`. Ground mode uses terrain for grade unless the caller supplies `designHeight(x, y, distance)`. Bridge and tunnel modes require this callback for a grade estimate. Otherwise `maxGrade` is null. Terrain steepness remains available in `maxGroundGrade`.
- For a wet bridge, available clearance is estimated as design height minus terrain height minus water depth. Compare with `minClearance` (default 0). Use the effective underside height for clearance or allow for deck thickness in the threshold. A boolean mask cannot supply depth.
- A profile row records `{point, distance, index, elevation, water, wet, height, grade, groundGrade}` and optionally `clearance`. Local grade is signed over the preceding interval. Peaks are absolute. Unknown samples stay null. Supplied callbacks with missing data produce warnings. Omitting a callback skips that check.
- Each issue includes `{code, message, point, distance, index}`. Warnings identify a representative location for each condition. A zero wet length can also mean missing coverage. Inspect the issues and sample availability.

## Saved track and road geometry

Use the height controls from the same saved cubic when evaluating the deck. A saved `pts` array of four game XYZ triplets converts with `[0,3,6,9].map(i => [pts[i], -pts[i+2], pts[i+1]])`. Keep adjacent pieces in traversal order. Reverse all four controls of a piece if its direction is reversed.

```js
import { analyzeDesign } from './src/geometry/index.mjs'

const crest = [[0,0,180], [100/3,0,182], [200/3,0,182], [100,0,180]]
const report = analyzeDesign([crest], { step: 5, maxGrade: 1, minRadius: 0 })
```

The ends have equal elevation. The peak local grade is 6% in both directions. A rounded summary and one profile row follow.

```json
{
  "length": 100, "netGrade": 0, "maxGrade": 6, "minRadius": null,
  "issueCodes": ["grade"],
  "midpoint": {"point":[50,0],"height":181.5,"grade":0,"radius":null,"index":0,"t":0.5,"distance":50}
}
```

`analyzeDesign` returns `{length, netGrade, maxGrade, minRadius, issues, profile}`. It samples the first and second derivatives of the cubic at adaptive intervals, with at least 16 intervals per piece. Local grade is vertical rate divided by horizontal speed times 100. Radius uses horizontal speed cubed divided by the absolute planar derivative cross product. Straight sections have null radius. A sharp heading change at a regular join has zero radius. Both ends of a join appear at the same distance so separate grades are visible. A stationary point with zero horizontal and vertical velocity has unknown grade. Vertical-only sections, disconnected pieces and nonfinite inputs are invalid. Passing a positive `minRadius` enables the radius warning.

## Limits for editor and agent use

All checks are advisory. Sampling can miss local extrema, wet strips narrower than the interval, or conflicts beyond the centreline. Small terrain spikes may reflect raster precision. A smooth sketch can still have an impractical turn or grade. Review both the fitted route and its sources before accepting changes. For larger networks spatially filter targets before snapping or auditing. Future checks should include corridor widths, bridge approaches, turnout tangency, vertical transitions and explicit intersection review using deck heights.
