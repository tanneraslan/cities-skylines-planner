# Checking the shoreline and fitting a straight bridge

Select a road or railway, expand **Shoreline & bridge fit**, enter the **full width** of the corridor in metres, then choose **Check route edges**. Include any shoulders, side paths or track clearance you want to keep on land. The map shows two dashed edge traces and a line between the estimated ends of each wet crossing. Select a warning or crossing to inspect its location.

## Working with a fixed drawbridge asset

1. Measure the asset in game. Enter its usable length as **Max span** and set the route to bridge mode. Set **Bend limit** to zero for a straight deck, allowing for small sampling errors. A nonzero value accepts that much sideways deviation in metres.
2. Find a crossing where the two edges and centerline leave the banks together. A skew crossing can need a longer structure than the water length seen on the centerline.
3. Keep the deck on one straight alignment. Offset the streets on land and put any approach bends behind the abutments. Use **Min radius** to check the approaches as well.
4. Check both banks for pier foundations, quay walls and room to connect the chosen asset. A short wet chord gives a lower estimate of the deck length needed. A fixed-length model can still fail to fit if the approaches are too close. Use the [vertical profile](vertical.md) to check height over water and [crossing checks](crossings.md) for nearby roads or rails.

The default bend allowance is 0.25 m. Radius and span limits start at zero, which disables those two comparisons. These are planner settings. The tool has no built-in dimensions for a Clark Street bridge or any other asset.

## Reading the results

| Result | Meaning |
| --- | --- |
| Center, left, right | Estimated metres along the route where each trace reaches water. Left and right follow the drawing direction. |
| Edges only | Distance where the center is dry and either edge touches water. Both edges wet at once count once. |
| Wet spans | Continuous runs with at least one wet trace. A dry island can split a crossing. Missing observations can split a run into incomplete sections. |
| Longest span | Longest straight chord between two verified banks. A span ending at the route boundary in water has no confirmed far bank. |
| Bend | Greatest sampled centerline deviation from that finite chord. Reversing along the chord also fails the straightness test. |
| Minimum radius | Smallest sampled horizontal centerline radius, including the approaches. A sharp heading change or sampled cusp has zero radius. A straight alignment has no measured bend. |

A ground route can produce `water` or `edge-water` warnings. Bridge mode checks `curved-span`, `span-length` and `span-incomplete`. Tunnel mode leaves water visible in the measurements and uses the separate vertical profile for cover. The radius check applies to all modes.

An `off-map` warning means the chosen width takes a sample outside the loaded map. `missing-water` means an in-bounds depth is unavailable. Unknown readings stay null. Each trace counts only intervals with known readings at both ends. A trace with no such intervals reports null. An incomplete span receives no straightness verdict or maximum length comparison. Inspect data coverage before interpreting a short length as good news.

## Interface

The browser asks for the full width. The MCP tool `route_corridor` and [geometry module](../src/geometry/corridor.mjs) take the **half-width**, measured from the centerline to either edge. For a 16 m road the API value is 8. The following example uses illustrative dimensions.

```js
import { inspectCorridor } from './src/geometry/corridor.mjs'

const result = inspectCorridor(city, feature, {
  halfWidth: 8,
  minRadius: 30,
  maxSpan: 65,
  straightTolerance: 0.25,
  step: 2,
  limit: 50,
  sampleLimit: 200
})
```

The city supplies `bounds`, `water` and `depths`. The feature supplies `kind`, `mode` and the horizontal cubic chain. All coordinates use `[east, south]` in metres. The inspector reads these values without editing the plan.

- `summary` includes `length`, `halfWidth`, `minRadius`, `waterLength`, `leftWaterLength`, `rightWaterLength`, `edgeOnlyLength`, `coverageComplete`, `unknownLength`, `spanCount`, `longestSpan`, `maxDeviation` and `issueCount`. Unknown length is the sum of intervals with at least one unverified sample across the three traces. Only complete spans contribute to longest span and maximum deviation.
- `issues` gives `code`, `message`, `point`, `distance` and cubic `index`. A bank incursion points to the affected side. The first water and edge contacts, worst radius and each structural warning are reported.
- `spans` gives `start` and `end` as horizontal distances along the route. `from` and `to` are the chord endpoints. `length` is their straight separation. The route distance between them is `end - start`. Each record also contains `deviation`, `complete` and `straight`.
- `samples` includes `distance`, `point`, `left`, `right`, `wet`, `leftWet` and `rightWet`. Set `sampleLimit` to zero to omit preview geometry. The module accepts 0–2,000 preview samples and a `limit` of 1–200 for each of the issue and span lists. Preview thinning and truncation leave the summary unchanged.

## Sampling limits

The default maximum sample spacing is 2 m. Curves receive extra samples, and an abrupt knot is sampled on both sides. The local tangent gives the lateral offsets. Depths greater than 0.1 m count as wet by default. The estimated shoreline lies halfway between the last dry and first wet samples. Earthwork, bank setbacks, bridge approaches and pier clearances need separate review.

The three traces do not cover the entire footprint. Narrow inlets between traces, tight kinks between samples and offsets on very sharp curves can be missed or distorted. Reducing the step cannot supply detail missing from the water raster. The module rejects oversized requests using a budget of 100,000 nominal sampling intervals before curvature refinement.

Run `node --test src/geometry/corridor.test.mjs` to check the synthetic shorelines, straight and bent spans, dry approach bends, curve radii, off-map edges and missing data.
