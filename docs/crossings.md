# Vertical checks at route crossings

Choose a road or railway and check its crossings with saved roads, tracks and accepted planned routes. Read results in station order, starting at the first control point. Add a vertical design to bridges and tunnels before relying on their elevation estimates.

**The reported gap is the absolute height difference between two centerlines.** It does not establish usable headroom or identify a bridge. A 6 m gap, for example, leaves less than 6 m of free space once a deck occupies part of it. Check the vertical order, structural depth, overhead equipment, vehicle envelope and geometry either side of the crossing in game.

| Status | Meaning |
| --- | --- |
| `at-grade` | Difference at most 0.5 m. Review for a conflict or intended junction. Geometric contact does not prove track or road connectivity. |
| `insufficient` | More than 0.5 m apart but below the chosen centerline target. |
| `separated` | More than 0.5 m apart and meeting the chosen centerline target. Verify actual headroom separately. |
| `unknown` | At least one elevation is unavailable. Add a design or inspect the saved geometry. |

I chose 5 m as a default screening threshold. Set it to suit the routes and structures under review. The near-level check takes precedence even if the requested threshold is smaller.

## Calculation

```js
import { inspectCrossings } from './src/crossings.mjs'

const result = inspectCrossings(city, features, {
  focusId: route.id, clearance: route.design?.clearance ?? 5, limit: 50
})
```

The function reads the loaded city and feature list without mutation. It returns `{total, crossings}` with the first 1–1000 requested rows, default 50. `total` counts all detected crossings before truncation. Each row gives plan `point` in [east, south] metres, horizontal `distance` along the focus, `targetId`, focus `designHeight`, `targetHeight`, absolute `separation`, `status` and `message`. Missing elevations and gaps are null. Saved IDs use `base-N` and are valid only for that snapshot. The selected feature and its source drawing are excluded from targets.

- Planned stationing follows the same adaptive arc-length tables as the vertical profile editor. A design uses its actual tangent or parabolic transition height at that station. A ground route lacking controls uses sampled terrain as an estimate. Surface water above 0.1 m leaves that estimate unknown because the terrain may be a channel bed. Undesigned bridges and tunnels stay unknown.
- A saved target uses its four game Y controls. After locating a planar crossing, the reader brackets the saved curve parameter and bisects the intersection with the focus chord for up to 36 iterations. It evaluates the cubic height at that parameter. The saved reference line can differ from the visible pavement or railhead.
- Plan and saved curves use adaptive chords with approximately 5 mm horizontal flatness tolerance, a relative control-length excess test of 0.00001 with a 1 m floor, and a 48 m chord cap. These tolerances describe the approximation. They cannot guarantee the position of a shallow crossing. The spatial lookup uses 64 m cells.

## Saved edges meeting at a node

The game can split a continuous road or track into two saved edges exactly where the proposed alignment crosses it. The check follows an adjoining edge for contacts within 0.10 m of a saved endpoint. Both edges must share a saved node ID and network kind. Their endpoint positions must agree within 0.01 m horizontally and, when known, 0.5 m vertically. A matching ID alone cannot establish the path across an offset intersection.

Two local directions from the saved network and two from the selected route must alternate around the contact. This keeps a split crossing visible while excluding a dead end, a touch that turns back, and a spur ending on a parallel route. The same rule works if either saved edge was drawn in reverse. A crossing does not create a new junction.

Hits within 0.01 m of the same node and within 0.01 m of one another along the selected route produce a single report. Its target ID and height come from the first qualifying saved edge in snapshot order. The check retains separate visits to the same node, distinct saved nodes at identical coordinates, different network kinds and separate decks. At a multiway node inspect the other incident roads or tracks as well.

## Limits

Only transverse interior crossings count. The first and last 0.10 m of the selected alignment and of each planned target remain excluded as possible junctions. Internal plan knots still count. A saved endpoint without a matching continuation, including one with missing node IDs or offset geometry, receives the same exclusion. The check does not invent a connecting segment across a junction gap.

The test compares rays 0.05 m either side of the contact, skips near-parallel angles with absolute sine at most 0.00001, and merges nearby duplicate hits on the same target when both stations differ by under 0.01 m. Tangencies, collinear overlap, close approaches, self-crossings, clearance across deck widths and junction validity need separate review.

To avoid partial reports, the check raises an error above 200,000 generated chords, 2,000,000 grid and node comparisons or 20,000 raw hits, or if a saved cubic exceeds subdivision depth 20. Shorten the selected route in that case. Zero reported crossings does not guarantee a clear alignment.

Run `node --test test/crossings.test.mjs` for synthetic controls, wet ground, near-level conflicts, profile transitions, split nodes, stacked decks, endpoint treatment and repeated crossings.
