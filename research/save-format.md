# Local save synchronizer

The planner can read a saved city without starting the game, installing a mod, or exporting via CS2MapView. This is an empirical decoder of one observed Cities: Skylines II layout. A game update can invalidate it. Keep edits in the planner and treat the snapshot as disposable.

## Run it

From the repository root, use Node 24 with its built-in Zstandard support. The save tools have no npm dependencies.

```powershell
node tools/saves/cli.mjs once --city "Example City"
node tools/saves/cli.mjs watch --city "Example City"
node tools/saves/cli.mjs once --file "D:\Copies\Example.cok" --city "Example City"
node tools/saves/cli.mjs once --dir "D:\Copies" --city "Example City" --out .local/second-city
node tools/saves/cli.mjs verify
node --test tools/saves/save.test.mjs
```

- Replace the example city with the **exact, case-sensitive city name in save metadata**. Directory mode requires it. A filename, autosave timestamp, or nickname can differ. On Windows the default directory is `%USERPROFILE%\AppData\LocalLow\Colossal Order\Cities Skylines II\Saves`. For other installations, game profiles, or cloud folders, point `--dir` at a folder of fully downloaded saves.
- The scanner checks up to three subfolder levels, skips directory links, sorts by modification time, and considers at most 10,000 `.cok` files. It reads metadata before decoding the newest matching candidate. Saves from other cities are ignored. Use a dedicated folder or `--file` if two timelines share the same name.
- A partial ZIP can be skipped during discovery. If the latest matching metadata points to an unsupported data layout, the import fails and the previous snapshot stays available. A missing match produces a diagnostic with the file count. An explicit file is checked against `--city` if supplied.
- The watcher polls after each pass, by default every 5 seconds. Directory watch mode collects file stamps, waits once for 1.2 seconds, then checks for changes before reading ZIP metadata. A changed file waits for another pass. The last selected path, city, identity, size and timestamps can rule out a repeat before opening that archive. Newer candidates still need checking. The full read also verifies its stamp and CRC. Use `--interval-ms` and `--settle-ms` with the standalone CLI. Ctrl+C ends the watcher. Unsaved changes cannot appear here.
- Live editor sessions can send `POST /api/watch` with a boolean `paused` field. Only the active companion loop responds. Pausing aborts the current wait and requests cancellation at the next safe boundary. A publication already in its final stage may finish. `GET /api/status` reports `watch.status` as `waiting`, `watching`, `pausing` or `paused`. The whole `watch` field is null without a live watcher. The switch is in memory and does not alter the plan, snapshot, CLI process or game settings.
- Directory mode and watch skip revisions older than the published modification time. Only `once --file` permits intentional rollback. Stop the watcher first to prevent it immediately selecting a newer save. A changed city requires its own `--out`. Only the default `.local/city` is used automatically by the planner.
- Keep the output local, outside game folders. Do not publish snapshots. Even a list of prefab names can reveal a player's installed content. The tool reads game files in read-only mode. It never copies the archive, contacts a service, or modifies game metadata.

## Snapshot contract

Read `snapshot.json` once, then resolve **every** member path against that manifest's containing directory. Finish loading a consistent set before swapping views. Check the manifest ID again when a viewer has been paused for a long time or a member disappears. The adjacent `versions/<id>/` files are immutable while retained. A watch event means the saved map changed, independently of planner annotations.

| Field | v1 representation |
| --- | --- |
| `version`, `id` | Integer 1 and the first 32 hexadecimal digits of SHA-256 over a decoder namespace, city and uncompressed SaveGameData bytes |
| `cityName`, `createdAt`, `modifiedMs` | Metadata city, UTC publication time and input filesystem modification time in milliseconds |
| `bounds`, `seaLevel` | `minX,minZ,maxX,maxZ` in game metres and observed sea level in metres |
| `network` | JSON array, with manifest counts `roads`, `rails`, and `unresolved` across network and waterway prefab references |
| `waterways` | Separate JSON array of waterway curves with `count`. Use water depth for actual water coverage |
| `terrain` | 4096 × 4096 headerless unsigned 16-bit little-endian absolute heights, multiply by 1/16 m |
| `water` | 2048 × 2048 headerless float32 little-endian depth in metres, clipped at zero |
| `prefabs` | JSON array of `{type,name}` records in registry order with manifest `count`. Opaque prefab identifiers are omitted |

Each member includes a relative `path`, `bytes`, and `sha256`. Raster descriptors also include `width`, `height`, `format`, and `scale`. Run `verify` with the same `--out` to check paths, file sizes and hashes.

Each network or shipping edge carries `kind` (`roads`, `rails` or `waterways`), `pts` (four XYZ cubic Bézier controls flattened to 12 numbers), `nodes` (start and end serialized entity references), `prefab`, `prefabType` and `tram`. Missing prefab references are explicit nulls. Tram-bearing roads remain roads. Road classes and custom bridges can be styled from exact prefab names, with generic fallback. Curves describe centrelines. They do not establish clearances, widths, directions, number of lanes or bridge opening behaviour.

**Coordinate handling.** X increases east, Y is vertical and Z increases north in this city. Both rasters span −7,168 to +7,168 m along X and Z, with the maximum excluded for indexing. Row zero is south. Column zero is west. Use `floor((x - minX) / spacing)` and `floor((z - minZ) / spacing)` with row-major indexing and spacing of 3.5 m for terrain or 7 m for depth. Reject off-grid samples. Preserve explicit network curves beyond the playable square. In a north-up view invert the screen Y axis once. For track grades sample the cubic in three dimensions and divide elevation change by horizontal distance along the curve. Check for zero projected length. Terrain-based clearance is approximate near decks and engineered embankments.

**Edit anchors.** Numeric node references and array order can change after a save. A junction can have several approach endpoints at different coordinates. Preserve topology via node references *within one snapshot*. Persist planner geometry in world metres and rematch anchors to new geometry using position, elevation, direction, prefab and neighbouring connections. Flag ambiguous matches, especially parallel tracks and grade-separated crossings.

## Reliability and recovery

The synchronizer checks regular-file identity, size, modification time and change time before and after reads and before promoting staged files. ZIP CRC and sizes are checked. The output uses a single-writer lock, a unique staging directory, flushed files and a final manifest rename on the same filesystem. During normal import failure the previous pointer survives. Network shares and simultaneous external edits can weaken filesystem guarantees.

A forced process kill may leave `.planner-sync.lock` in the output. Inspect the PID saved there. Only after confirming no import process is active, remove that one stale file and rerun `verify`. Unrecognized, manually edited or unmarked folders are deliberately preserved. After publication the cache retains the current revision, at least two other marked revisions when available and a five-minute grace period. It checks each candidate's own manifest and hashes before deleting only its known cache files. Budget roughly 49 MiB per typical snapshot. Cache pruning does not archive a history. If verification reports corruption, choose a fresh output folder and reimport from the authoritative save.

## How this decoder works

These observations come from the local save archives and direct comparison with the earlier atlas extraction. No upstream compatibility guarantee is assumed. The code to inspect on the next game patch is [archive.mjs](../tools/saves/archive.mjs), [decode.mjs](../tools/saves/decode.mjs), [publish.mjs](../tools/saves/publish.mjs) and [sync.mjs](../tools/saves/sync.mjs).

1. Read the ordinary ZIP central directory and only the unique `.SaveGameMetadata` and `.SaveGameData` members. Accept stored or deflated entries. Reject encrypted entries and unsupported archive layouts. Caps include 1 GiB archive, 4 MiB metadata, 512 MiB game data and 8 MiB directory. Avoid ZIP64 and multi-volume files. Use trusted local saves only.
2. In game data skip the leading length-prefixed preamble. Each subsequent block has little-endian 32-bit unpacked and packed lengths, then a Zstandard frame or an empty payload. Validate boundaries, block counts and lengths before decoding on demand. The importer permits 256 MiB per unpacked block and 4 GiB cumulative declared size. Large saves may still require substantial RAM.
3. The first three blocks are counted tables of components, systems and archetypes. Each archetype gives an entity count and component indices. One block follows for each archetype and then each system in table order. A component flag mask of `0x06` identifies serialized columns in the observed layout. Tag-only components have no serialized column.
4. Require `Game.Net.Edge` and `Game.Net.Curve` with a Road, TrainTrack or Waterway tag. Edge values are two little-endian entity indices. Curve values occupy 48 bytes each. For packed columns with flag `0x20`, integrate byte deltas modulo 256 **continuously across all planes**, then deinterleave. Each curve has four float32 triples with a 12-byte stride. PrefabRef has a four-byte stride.
5. Read `Game.Prefabs.PrefabSystem` as a name registry. String lengths count UTF-16 code units while the payload uses UTF-8. Map each PrefabData index into this table and resolve references via the cumulative entity base plus row index. The presence of a building prefab does not by itself prove a placed building, entitlement or currently enabled mod. Keep local playset and package evidence separate.
6. In `Game.Simulation.TerrainSystem` the second 4096-square raster starts at byte `20 + 2 × 4096²`, with two packed byte planes. In `Game.Simulation.WaterSystem` the first 2048-square field starts at byte 28 with four packed planes. Depth and sea level are distinct. Validate section sizes, dimensions, extents and finite values. Expanded-map bounds need a new decoder.

## Validation and next work

Four separate local revisions of the same modded city were imported read-only.

| Revision | Roads | Rails | Roads with tram track | Waterways | Prefab registry | Unresolved |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 1,227 | 125 | 0 | 1 | 4,035 | 0 |
| 3 | 1,226 | 281 | 0 | 1 | 4,060 | 0 |
| 4 | 1,393 | 339 | 21 | 3 | 4,179 | 0 |
| 5 | 1,586 | 338 | 21 | 21 | 4,280 | 0 |

Revision 5 exposed 15 distinct road names and seven rail names, including gravel, highway, bridge and yard variants. Comparing its output with an independent earlier atlas export of an equivalent autosave gave exact equality for the multiset of 1,924 typed curves, the incidence of curve ends at junctions after renumbering, all 16,777,216 converted terrain samples and all 4,194,304 clamped depth samples. Array order and raw entity numbers differed. These comparisons validate continuity with the earlier extractor. Validate absolute coordinates and elevations against live game reference points before overlay deployment.

Synthetic tests cover ZIP checks, frame handling, a full-size raster fixture, Unicode prefab names, exact-city selection, watch deduplication, explicit rollback, publication failures and cache protection. Test more cities and game builds before claiming general compatibility. Next candidates are lane data, placed building transforms, district polygons, zoning, network names, routes and detailed bridge attributes. Use a version-aware in-game adapter if a future format stops decoding. Never write planner edits into the save archive.
