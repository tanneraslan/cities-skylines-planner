# Vertical alignment

Select a road or railway and choose **Edit vertical profile**. The chart shows ground in green, water in blue and the design in orange. Click inside the chart to add a grade point. Adjust its distance, elevation and transition length in the table, then select an issue to locate it on the map. Check the grade limit and clearance or cover every time you change the alignment mode.

The first and last heights set the tie-ins. Interior dots indicate where two grade tangents would meet. This is a point of vertical intersection, or PVI. A rounded crest passes below its dot. A rounded sag passes above it. Set the transition to zero to force the route through the dot. A change of slope there produces an `abrupt` warning.

## Worked example

Consider a 1 km approach that starts at 184 m and ends at 188 m, with a 190 m PVI halfway along it. Set a 200 m transition around the PVI. The inbound grade is +1.2% and the outbound grade is −0.4%. The design exceeds a 0.95% target even though its endpoint-to-endpoint grade is only +0.4%.

| Distance | Design height | Grade | Location |
| ---: | ---: | ---: | --- |
| 0 m | 184.0 m | +1.2% | Start |
| 400 m | 188.8 m | +1.2% | Curve begins |
| 500 m | 189.6 m | +0.4% | PVI station |
| 550 m | 189.7 m | 0% | Highest point |
| 600 m | 189.6 m | −0.4% | Curve ends |
| 1,000 m | 188.0 m | −0.4% | End |

Over flat terrain at 187 m the deepest cut is 3 m at the start. The highest fill is 2.7 m at distance 550 m. These are depths along the route centerline. Earthwork volumes would require the roadbed width and slopes on both sides.

## Shared module

The browser editor and plan analysis use [profile.mjs](../src/geometry/profile.mjs). The module has no storage, UI or network dependencies.

```js
import { compileProfile, verticalProfile } from './src/geometry/profile.mjs'

const design = {
  limit: 0.95,
  clearance: 5,
  points: [
    { fraction: 0, height: 184, transition: 0 },
    { fraction: 0.5, height: 190, transition: 200 },
    { fraction: 1, height: 188, transition: 0 }
  ]
}
const designLine = compileProfile(1000, design)
const crest = designLine.at(550)
const alignment = [[[0, 0], [1000 / 3, 0], [2000 / 3, 0], [1000, 0]]]
const report = verticalProfile(alignment, design, {
  mode: 'ground', step: 5, elevation: () => 187, water: () => 0
})
```

- `fraction` is the proportion of cumulative horizontal arc length, starting at 0 and ending at 1. Controls must increase strictly. A horizontal edit moves the stations proportionally. Recheck the design afterward.
- `height` is an absolute game elevation in metres. `transition` is the full horizontal length in metres of a symmetric parabolic curve. Half lies on either side of the PVI. Endpoint transitions must be zero. Adjacent curves can touch. Overlap or extending beyond an endpoint invalidates the design.
- `limit` is the maximum absolute grade in percent. `clearance` is the requested vertical separation in metres. These are user-selected targets.
- `compileProfile(length, design)` returns the inputs, signed `netGrade`, absolute `maxGrade`, computed `controls` and `at(distance)`. The latter evaluates `{height, grade}` in drawing order. Each control includes its `distance`, `begin` and `end`, `gradeIn`, `gradeOut` and `actualHeight`. At an abrupt internal grade point the returned grade is the outgoing one.
- `verticalProfile(cubics, design, options)` adds horizontal location, terrain and water sampling using `[east, south]` coordinates. It returns `length`, `mode`, `limit`, `clearance`, `netGrade`, `maxGrade`, `controls`, `profile`, `waterLength`, `cut`, `fill`, `minClearance`, `minCover` and `issues`. Each issue includes `{code, message, point, distance, index}`. The index identifies a horizontal cubic.
- `profile` contains ordinary terrain stations plus exact design stations at PVIs, transition ends, grade extrema and any interior crest or sag. Each row includes the signed design grade in percent. The optional `step` defaults to 5 m. Keep the full profile for local calculations. A stored or displayed summary may have fewer rows.

## How the checks work

Let `L` denote transition length, `u` the distance from its start, and `g₁` and `g₂` the incoming and outgoing slopes expressed as rise divided by run. For a nonzero transition the design height at `u` is

`h(u) = h(PVI) + g₁ (u − L/2) + (g₂ − g₁) u² / (2L)`.

The slope changes linearly from `g₁` to `g₂`. Its largest absolute value occurs on a tangent or at a transition boundary. The grade check therefore sees a short steep tangent even when ordinary terrain samples miss it. Distance along a plan cubic uses an adaptive approximation.

| Mode | Tested quantity | Result |
| --- | --- | --- |
| Ground | Design height minus terrain height | `cut` and `fill` are the worst profile rows with negative and positive `delta` respectively, or null. Water produces a crossing warning. |
| Bridge | Design height minus terrain height and water depth | `minClearance` is the lowest sampled separation over wet cells only. Include structural depth in the requested margin if the profile follows the riding surface. |
| Tunnel | Terrain height minus design height | `minCover` uses the ground or riverbed, including both endpoints. A portal may trigger a warning. Account for the tunnel crown in the target. |

Unknown ground, water or numeric depth is reported where it affects a check. Unknown and inapplicable extrema remain null. A boolean water mask can show a crossing but cannot establish its water surface. By default, numeric depths greater than 0.1 m count as wet. Short strips, sharp terrain changes and obstacles off the centerline can escape sampling. These checks provide planning feedback. They do not model structures, vertical comfort criteria, vehicle envelopes or game placement limits.

Run `node --test src/geometry/profile.test.mjs` to reproduce the examples and validation checks.
