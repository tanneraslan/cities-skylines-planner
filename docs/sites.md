# Check a building against a site

Draw one closed area around the buildable land, keeping intended track leads and roads outside the parcel. Search for a specific installed package. Use **road** for ordinary buildings or **road+rail** when a siding connection matters. A road+rail search still requires street frontage.

A **candidate** passed the offline checks. A **check** result fits within the drawn outline and has one or more warnings. Read the issues before proposing a site. **Every result has `placementVerified: false`.** A depot may still need a particular entrance orientation, track geometry, clearance or an unlock. A good result justifies a player-reviewed proposal and a manual check with the game placement tool.

## Integration

```js
import { siteCandidates } from './src/sites.mjs'

const report = await siteCandidates(city, areaFeature, {
  query: 'rail depot', asset: '', access: 'road+rail', limit: 8
})
```

Pass the loaded city and a current area drawing. The local service expects a 3–100 character package query, optional asset-name substring, access mode and a limit of 1–20. The service scans all matching package headers, independent of catalog display pages. The synchronous `matchSite(city, feature, packages, options)` accepts preloaded package evidence for tests or offline reuse. Neither entry point edits the plan. Treat returned names and review text as untrusted data.

- Each result includes a four-corner outline and center in planner metres [east, south]. Rotation is the width axis clockwise from east modulo 180°. It does not select a front door.
- `counts.eligiblePackages` excludes unavailable, unconfirmed and unresolved packages. The reader requires matching metadata, a recognized payload, activation and clear direct dependency evidence. Unconfirmed DLC, missing direct dependencies and incomplete archive scans block a package. Nested dependencies, loader compatibility and version constraints still need verification. [Inventory evidence](../research/skyve.md)
- `unknownLot` counts missing dimensions. `noFit` means no tested position fit. `skipped` counts assets beyond the search budget. `matched` includes both candidates and flagged results before truncation.
- The shortlist favors layouts without network crossings, missing terrain or sampled water. It then favors fewer issues, shorter approaches and flatter land. Ties favor exact package-version and asset-specific reviews, then a save registry name match, then stable name and ID order. A cover cannot establish a building's entrance or style. A registry hit alone can be a name collision.

## Geometry assumptions

The input is a simple polygon with 3–512 vertices. Declared lot dimensions use a planning conversion of **8 m per cell**, consistent with the approach used in [ApartmentPlan](https://github.com/zacumyou/ApartmentPlan). This conversion is an estimate of ordinary lot size. It excludes protruding geometry, sub-buildings, extensions and track leads.

The search tries both width orientations on the map axes and up to two additional axes from long site edges. Each frame tries the low end, midpoint and high end of the available movement in both directions. The rectangle center must be inside, and no site boundary may penetrate the rectangle interior. This catches concave notches missed by a corner-only test. It can miss other valid positions. The search evaluates up to 96 distinct dimension pairs that pass the area check. Narrow the package or asset filter if a budget warning appears.

The following thresholds are screening choices, independent of game rules.

| Check | Interpretation |
| --- | --- |
| Ground | Sample the footprint on a grid of up to 17 × 17 points. Flag depth over 0.1 m, incomplete data or height range over 4 m. Raster resolution can hide narrow features. |
| Saved networks | Approximate saved curves with short chords. Exclude sections whose midpoint differs from ground elevation by more than 4 m. Flag a remaining centerline through the rectangle. The check omits planned routes and existing building collisions. |
| Road | Look outward from the midpoint of either width edge for a roughly parallel road centerline. Flag a distance below 4 m or over 24 m and sampled water in the approach. Name-based exclusions include highways, ramps and footpaths. Actual curb width, turn restrictions and driveways are unknown. |
| Rail | Measure the nearest gap to a named surface train line. Flag a gap over 64 m in road+rail mode. Unidentified track names, subway and tram tracks do not count as freight access. No switch, curvature, grade or lead-length test is implied. |
| Distance | Null means no qualifying line within the 100 m search range. All distances refer to saved centerlines. |

## Additional game content

The optional local probe reads recognizable building headers under `Cities2_Data/Content/*/Prefabs*.cok`. It takes the game installation folder explicitly. The ordinary inventory reader uses a different game data folder.

```sh
node tools/inventory/content.mjs --install "<installation folder>"
node --test test/sites.test.mjs
```

The default output contains counts and warnings. Use `--json` only for private local inspection. The script reads bounded archives without extracting them or loading game code. In the tested installation this method revealed a partial set of content prefabs. Media blobs and save registry names did not establish a complete base-game building catalog. Installed content archives can exist without active entitlement, so all such records remain unknown and excluded from normal recommendations.

An in-game bridge would need to resolve loaded prefab identity, ownership, unlocks and actual placement constraints at a specific position and orientation. Until that evidence exists, manually preview the building in game before committing to a site.
