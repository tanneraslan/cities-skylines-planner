# TAN-29 · Recovering saved transport paths

The local reader can reconstruct a transport line's saved lane path when its references, endpoint parameters and all curve joins validate. The viewer still needs the original waypoint list for stop locations and as a fallback. These findings are empirical observations of local saves. No external service, active game or installed exporter was used.

## Interface and display

`manifest.lines.count` counts all line records. The optional `manifest.lines.pathCount` counts lines with complete lane geometry. The existing `lines.json` member and [waypoint contract](save-coverage.md) are retained. Older snapshots lack these optional fields. A new decoder namespace ensures an unchanged save can be reimported with path information.

- A resolved line includes `path`, an ordered array of `{from, to, cubics}`. There is one segment per source waypoint. The last segment returns to waypoint zero. The indices refer to the original waypoint list.
- Each entry in `cubics` is a flat 12-number array of four XYZ control points in raw game metres. These oriented lane curves already incorporate the start/end trimming and direction of travel. Project each point as `[x, -z]` for the planner. Curves can reach outside the playable square, especially on external connections.
- Draw the path in order. Keep stop symbols at `waypoints[i].pos` and retain the optional matching place index. The lane may be offset from the boarding point. One inspected city's ship stops were up to about 223 m away from their lane endpoints. Joining the path to these symbols would introduce artificial detours.
- If `path` is absent, retain an explicitly schematic waypoint line. For current imports `pathReason` indicates why the observed data was insufficient. Never infer geometry between incomplete lane segments. Existing planner proposals remain separate from the saved transit layer.

## Auditable reconstruction

1. Match `Game.Routes.Segment` entities to the current transport line using the serialized `Game.Common.Owner` reference. Order by the saved segment index. Internal service routes can share the archetype. Ignore owners that do not resolve to transport lines.
2. Parse the dynamic `Game.Pathfind.PathElement` buffer with component flags 4. Each entity row starts with an unsigned little-endian 32-bit element count. Each element has a 32-bit lane reference, one parameter byte, optional float32 values and one trailing tag. The low nibble describes the start parameter and the high nibble the end. Codes 0 and 1 are literal parameters. Code 2 reads an inline float, start first. In the observed records the trailing tag was 2 on the first element of a row and 0 elsewhere.
3. Require finite parameters in [0,1]. Cross-check the first and last lane IDs against the two references in `Game.Routes.PathTargets`. Its two following floats must match the initial and final parameters within 0.001. This is a tolerance in curve parameter space. It does not imply a fixed distance or positional accuracy.
4. Resolve references through the cumulative archetype entity ranges. Load only referenced archetypes with both `Game.Net.Lane` and `Game.Net.Curve`. Use the existing 12-byte packed point decoder to recover four XYZ controls. The absence of a direct serialized `Game.Routes.CurveElement` array does not prevent using these lane references.
5. Given the cubic B and the saved interval [a,b], the exact subcurve controls are B(a), B(a) + (b − a)B′(a)/3, B(b) − (b − a)B′(b)/3 and B(b). This preserves travel in reverse as well as partially traversed lanes. Skip zero-travel elements after resolving and checking their join.
6. Every segment must contribute a curve. Require consecutive joins in 3D, including the final return to the first curve, within 0.01 m. Never snap or insert a connector to pass the check. The line is emitted with a complete path or with no path at all.

A missing row, empty path, non-matching target, absent lane, duplicate segment, discontinuity or open loop gives a line-specific reason. If the optional binary representation cannot be parsed reliably, all lines in that import retain their waypoint data with `unsupported-path-buffer`. The optional reader caps both segment counts and total path references at 250,000. The base decoder and save-integrity checks remain independent.

## Local verification

The survey used 36 compatible populated save files from the local installation, including multiple revisions of the same cities. Counts describe records in those files. No private coordinates or save contents are included here.

| Observation | Result |
| --- | ---: |
| Saves with at least one transport line | 23 |
| Lines examined | 230 |
| Complete lane paths | 211 |
| Fallback due to empty path-element rows | 19 |
| Complete segment records | 743 |
| Emitted nonzero-travel cubic sections | 28,347 |
| Largest 3D separation between exported neighbours, including loop closure | Under 0.0007 m |

The completed sample contained 101 shipping, 60 train, 26 tram, 13 metro and 11 ferry lines. Bus and air paths still need representative supported saves. A separate 12-line snapshot provided 56 fully resolved segment records. Every one of its 1,415 lane references resolved to a saved curve. The rail-planning save has no recorded lines and therefore cannot exercise this feature.

These checks establish consistency with the saved lane references. They do not independently validate live vehicle routing, journey distance, schedules or fare calculations. Some reconstructed lengths differed from another scalar in `Game.Pathfind.PathInformation`. Its exact meaning was not established. Do not present a geometric curve length as an official reported service distance.

Run `node --test tools/saves/*.test.mjs`. The [synthetic route fixtures](../tools/saves/routepaths.test.mjs) use a separate de Casteljau evaluator to check sections in both directions and exercise variable lengths, malformed buffers, ordering, closure, offset stops and incomplete-line fallback. See the [route path reader](../tools/saves/routepaths.mjs) and [line assembly](../tools/saves/locations.mjs).
