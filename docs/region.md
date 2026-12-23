# Reading a region before planning

Use the region report to compare candidate sites. Select a single area drawing or supply a box in plan metres. A rail approach near a mostly dry, gently sloping site is a reason to investigate further. Check the actual frontage, track geometry, intervening water, grade separation and existing buildings before placing anything.

## What the numbers mean

- **Area** is the horizontal polygon area in square metres. Divide by 10,000 for hectares. A concave outline excludes the space inside its notches.
- **Relief** is the maximum minus minimum sampled terrain elevation, including the bed under water. `low` and `high` are the corresponding plan coordinates. The extrema can miss narrow embankments or excavations.
- **Water percentage** is the share of samples with a known water reading above 0.1 m deep. Dry gradient estimates use only samples with known terrain, known dry water readings and at least one dry neighbour on each axis. **Flat percentage** is the share of those gradient estimates at or below the requested grade. The default 3% is a comparison setting. It has no bearing on train design limits.
- **Road and rail approaches** are the nearest eligible saved centerlines within the search radius. Distance is measured horizontally from the selected polygon. A distance of zero means a qualifying point lies on or inside the selection. It does not prove a usable connection, a permitted driveway or a clear route to it.
- **Buildings** count saved building records whose oriented lot rectangles overlap the selection. A position substitutes for the lot when dimensions or rotation are unavailable. `pointOnly` counts those records. Lot rectangles come from the declared lot cells and saved transform. Actual building models and extensions can differ.
- **Zoning** counts individual 8 m cells with positive overlap. A partial cell counts once. Touching a lot or cell along its outside boundary alone does not count. Zone totals are records, so multiplying by 64 cannot establish available floor area or vacant land.
- **Utilities** count saved standalone power and pipe segments whose centerlines meet the polygon, including boundary contacts. Embedded services, active flow and available capacity are unknown.

Missing layers return null. A zero count describes only the decoded records from the current snapshot. All counts exclude proposed future works.

## Module contract

[region.mjs](../src/region.mjs) exports a synchronous, read-only function shared by the browser and server. Supply the loaded city with terrain, water and network data. Attach the decoded `places`, `zoning` and `utilities` layers if present. Leave absent layers null.

```js
import { inspectRegion } from './src/region.mjs'

const report = inspectRegion(city, [-300, -700, 700, 300], {
  step: 8,
  flatGrade: 3,
  reach: 250,
  limit: 8
})
const polygonReport = inspectRegion(city, { kind: 'area', points: outline })
```

The box order is `[left, top, right, bottom]`. Points use `[east, south]` in metres. Select a current simple area with 3–512 vertices inside the map. Self-intersections, repeated boundary contacts and areas below one square metre are rejected.

The report includes `bounds`, `area`, `terrain`, `access`, `buildings`, `zoning`, `utilities` and `warnings`. `access.road` and `access.rail` each contain a saved segment ID, prefab, plan point and distance, or null if no candidate was found. The building and utility example lists are separately limited. Treat prefab names and categories as display data. IDs apply only to the current snapshot.

## Sampling and limits

The grid starts at the requested `step` in metres, with a minimum of three columns and rows. Spacing increases as needed to stay under 16,384 candidate locations. The report gives the larger actual spacing, in-polygon sample count, known water count and number of valid gradient estimates. Slope uses central differences when possible and a one-sided difference near an edge. A small or very thin polygon may provide too few samples for stable percentages. Missing terrain and depth readings stay unknown.

Network curves are approximated by chords with up to 0.1 m control displacement from a straight cubic. Approach chords are additionally limited to 8 m. The closest point on each is screened against the saved height curve. Points more than 4 m from terrain or in known water are skipped. Prefab names screen out obvious highways, ramps, pedestrian paths, tram, subway and metro segments. This filter cannot establish track use or transport access. Narrow contacts can be sensitive to approximation.

`step` must be at least 0.25 m. `flatGrade` is a nonnegative percent, `reach` spans 0–5,000 m and `limit` spans 0–50 examples. A bounded geometry work budget interrupts unusually complex checks and requests a smaller selection.

Run `node --test test/region.test.mjs` for synthetic cases covering slopes, concavities, rotated lots, partial zoning runs, approach filters, utility crossings and absent layers.
