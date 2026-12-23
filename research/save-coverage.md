# TAN-29 · Saved places, transport lines and road coverage

The local importer now separates actual building entities, transport stops, outside connections, route waypoints and per-road coverage scores. Continue using the save workflow in [save-format.md](save-format.md). This is a revision of the decoder with two optional v1 manifest members. An existing five-member snapshot still verifies. A fresh import of the same source produces a new revision ID and two additional files. The prior snapshot remains usable until publication completes.

```powershell
pnpm run snapshot --city "Example City"
node tools/saves/cli.mjs verify
node --test tools/saves/*.test.mjs
```

The original [CSL Map View workshop description](https://steamcommunity.com/sharedfiles/filedetails/?id=845665815) shows why people want a transport map, route list, and route numbers. The [CS2MapView project](https://github.com/gansaku/CS2MapView) uses a separate in-game export workflow. Here the input is the local save. The findings below come from the observed binary data and synthetic fixtures. No external viewer or game mod is required.

## Consumer contract

Use relative paths exactly as for the other files. Missing optional files in a legacy manifest mean **unknown**. A present, empty array means no qualifying records were decoded.

| Location | Saved values | Meaning |
| --- | --- | --- |
| `manifest.places` | `path,bytes,sha256,count,buildings,stops,connections` | JSON array of mapped entities |
| `manifest.lines` | `path,bytes,sha256,count` | JSON array of saved line records |
| `manifest.network.coverage` | Number of road edges carrying the supported buffer | Counts edges even when all scores are zero |
| `network[i].coverage` | Optional array of nine pairs of raw float values | Missing for unobserved or unsupported layouts. Do not interpret the scores as probabilities |

**Places.** Each record holds `kind` (`building`, `stop`, or `connection`), `pos` in raw game XYZ metres, `rotation` as a quaternion in XYZW order, `prefab`, `prefabType`, `lot` as two cell counts or null, `service` as a display group or null, and `flags` as selected component names. Plan coordinates are `[pos[0], -pos[2]]`. A prefab reference can be unresolved. Keep its position available without guessing a name.

- The display groups are health, fire, police, education, deathcare, mail, administration, cargo, transit, park, utilities and parking. Classification is tag-based and uses the first matching group. Check the full exported flags when a facility serves several roles. Buildings with a parent or upgrade can carry their own building record. `Owner` flags help avoid counting an entire complex as separate facilities.
- A transport stop must have both the generic component and a recognized bus, tram, train, subway, ship, ferry, airplane or taxi tag. This excludes mailboxes, work markers and bicycle parking. Stops may serve freight or belong to a station complex. They need not be on a running line.
- An outside connection can also carry hospital, police, school and fire service tags. Keep these map-edge transport markers separate from in-city stops and service buildings. Their coordinates can be just beyond the playable bounds. Utility-only boundary connectors are outside the current transport filter.
- Use the lot as a reference rectangle around the transform origin. For an upright quaternion, project its local right axis into plan coordinates as `[1 - 2 qy², 2 qy qw]`. Multiply width and depth by approximately 8 m per cell. Use full quaternion rotation for tilted objects. Clipping, expansion modules, custom pivots and irregular assets can change the real occupied area. These rectangles cannot establish collision clearance.

**Lines.** Each record has `id, prefab, number, color, type, cargo, waypoints`. The ID is local to a snapshot. Numbers can repeat between modes. The RGB display color comes from the first three saved color bytes. Mode hints are bus, metro, tram, train, ship, ferry, air, freight or other. They come from the internal line prefab name. Custom names can need additional mappings. A cargo ship keeps type `ship` with `cargo: true`.

Each waypoint has `pos` and `place`. A non-null place is a zero-based index into this revision's entire places array. Accept zero as a valid index. A waypoint can be a routing aid with no stop. Maintain order and preserve gaps in associations. Draw stop markers or an explicitly schematic line. **The ordered waypoints do not recover the road, track or shipping path between them.** Do not use straight joins for grade, line length, platform access or service analysis. Route buffers and curve elements in the observed files lack directly serialized geometry. Route reconstruction needs additional validated path and lane decoding or an in-game exporter.

## Evidence and safeguards

The read-only survey covered 36 populated save files from this PC using the supported raster layout. Several are revisions of the same cities. All 36 produced place and line arrays, with no unresolved location prefab references in that sample. Counts ranged from 23 to 1,011 building entities and zero to 13 lines. No save names, user IDs, route labels, raw archives or city geometry are bundled here.

| Example | Buildings | In-city transport stops | Transport connections | Lines | Ordered waypoints | Linked to exact stop reference within 0.1 m | Roads with raw coverage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Rail planning city | 0 | 0 | 21 | 0 | 0 | 0 | 1,085 |
| Populated A | 992 | 123 | 28 | 12 | 56 | 55 | 1,698 |
| Populated B | 832 | 100 | 16 | 13 | 38 | 29 | 1,467 |
| Populated C | 580 | 20 | 14 | 0 | 0 | 0 | 780 |

The rail planning save contains a road and rail buildout with **zero** qualifying building entities. All 21 generic transport stops there are outside connections. All 1,085 observed service coverage buffers are zero. The presence of hospitals, depots, stations or landmarks in the prefab registry alone would give misleading conclusions about this map.

### Binary observations

- The prefab registry header contains two counts. Some saves have additional entries after the first count. Read their sum and require complete consumption of the observed string-pair plus 16-byte identifier layout. Another, older file family had different registry, terrain and water layouts. It remains unsupported.
- `Game.Objects.Transform` is seven little-endian float32 values per entity. The first three are position and the last four form a unit quaternion. Check for finite positions and near-unit rotations. Accept building entities only with `Game.Buildings.Building`. The matched prefab's `Game.Prefabs.BuildingData` contains two leading 32-bit lot dimensions in a 12-byte record. Reject implausible dimensions. The nominal size embedded in some asset names disagrees with this data.
- To check the scale, project the nearest co-oriented non-service building centres onto the first building's local right axis and divide the separation by half the sum of the lot widths. The observed medians were about 8.00004, 8.00002 and 8.00002 m per cell in three populated saves. Gaps and asymmetrical pivots produce outliers.
- `Game.Routes.TransportLine` entities supply the line template, number and color. Associate waypoint records via `Game.Common.Owner`, sort by `Game.Routes.Waypoint`, and require contiguous indices starting at zero. `Game.Routes.Position` carries the XYZ triple. For a stop link require both the exact `Game.Routes.Connected` entity and a 3D position difference within 0.1 m. Ignore waypoints owned by unrelated routes.
- The decoder rejects invalid transforms, out-of-range positions, truncated records and malformed line ordering before activating a new snapshot. The synthetic fixtures exercise outside connections with false service tags, false transit markers, missing references, ordering, color, cargo classification, invalid coverage buffers and verification of both manifest variants.

### Service coverage is a measured field with uncertain units

`Game.Net.ServiceCoverage` is a per-road dynamic buffer in the observed saves. Each record has a 32-bit count of nine and eighteen float32 values. The decoder exposes nine unscaled pairs only when every row in the archetype has the expected size, count and finite values. Other roads have no field. Both genuine zero and scores above one occur.

A separate `Game.Prefabs.CoverageData` field, where present, had 13 bytes. Its final byte correlated with these facility families across multiple saves. This is an exploratory cross-check. The mapping from prefab category to road-buffer slot, pair ordering, units, thresholds and the ninth slot still need controlled game-side verification.

| Observed category byte | Recurring prefab examples |
| --- | --- |
| 0 | Hospital, medical clinic |
| 1 | Fire station, firehouse |
| 2 | Police station, police headquarters |
| 3 | Parks, recreation sites, some landmarks |
| 4 | Mailbox, post office |
| 5 | Elementary school |
| 6 | Emergency shelter |
| 7 | Welfare office |
| 8 | No direct match established |

For a future coverage layer, compare before-and-after saves from a controlled map with a single new facility, a disconnected street, a one-way road, and a bridge. Check each score against the game's own overlay at both road ends. Repeat after simulation settles, then disable the facility and compare again. Until then expose raw pairs only in diagnostics. Any network-distance or walking catchment model should be labeled as a planner estimate.

## Implementation references

The reader is in [decode.mjs](../tools/saves/decode.mjs) and [locations.mjs](../tools/saves/locations.mjs). Versioned publication and integrity checks are in [publish.mjs](../tools/saves/publish.mjs). Run [the location fixtures](../tools/saves/locations.test.mjs) and [the archive and publication fixtures](../tools/saves/save.test.mjs) before changing the binary contract.
