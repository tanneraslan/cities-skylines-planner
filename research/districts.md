# TAN-29 · Saved district boundaries

The importer exposes the player's saved district polygons through an optional v1 snapshot member. It also joins qualifying building entities to district IDs within the same revision. This layer uses the game's area vertices directly. It does not infer neighborhoods from street geometry or planning sketches.

## Consumer contract

- A current import has `manifest.districts = {count, path, bytes, sha256}`. Resolve the path against the snapshot directory and load the array with the other members of that revision. Older five- and seven-member snapshots remain verifiable. Missing `districts` means unavailable. A present empty array means the save contained no qualifying districts.
- Each entry is `{id, points}`. The ID is `district-` plus the entity index within this snapshot. Each point is an XYZ triple in raw game metres. Use `[x, -z]` in the planner. Close the final segment to the first point when drawing. Preserve both clockwise and counterclockwise rings.
- A building record in `places.json` can have `district`, a string matching the current polygon ID. This comes from the building's saved assignment. An absent property means no resolvable assignment. Rebuild joins after each snapshot change. Keep planner feature IDs separate.
- District names, custom text, administrative settings, policies and service assignments are outside this export. Use a neutral label in a viewer and distinguish the saved boundaries from proposed areas. A district boundary alone does not establish a facility's service coverage.
- The decoder namespace changed so a new import can populate the layer even when the underlying save has not changed. See [save setup](save-format.md) and [places and transport records](save-coverage.md).

## How the boundary is read

The entity archetype must carry both `Game.Areas.Area` and `Game.Areas.District`. The observed `Game.Areas.Node` dynamic component has flag value 36. Its payload begins with a packed 32-bit node count per entity and continues with all nodes in row order. Decode each section by integrating byte deltas and restoring byte planes at strides 4 and 16 respectively. The first three float32 values of a node give world XYZ. The fourth was often a sentinel and is discarded. The associated geometry and triangle tags need no rendering reconstruction for a boundary overlay.

For a building with `Game.Areas.CurrentDistrict`, read the serialized 32-bit reference and emit the join only if that ID exists in this revision's district set. An unknown reference, including the all-ones sentinel, produces no join.

Validation requires the supported component layout, exact byte counts, at least three vertices per ring, finite coordinates inside the standard map with a one-metre edge allowance, and nonzero signed area. Both windings occurred in real saves. Reject layouts with more than 25,000 districts or one million total vertices. An invalid new snapshot leaves the last published version available. This parser has no demonstrated support for disconnected components, holes or expanded map bounds. Map tiles, extractor areas and other area classes are excluded.

## Evidence

The cross-check used 36 local populated save revisions compatible with the current terrain and water reader. Several are successive saves of the same city. A second pass tested each building centre geometrically against every district in its revision using ray crossings in the XZ plane, independently of the saved assignment field.

| Observation | Across 36 revisions |
| --- | ---: |
| District rings | 382 |
| Buildings | 22,586 |
| Buildings with a saved district assignment | 6,000 |
| Assigned centres inside the matching ring | 6,000 |
| Additional unassigned centres inside a ring | 0 |
| Assigned centres outside their saved district | 0 |

The rail-planning city contains no saved districts. Importing it into a separate temporary planner home produced an empty array as expected. No city names, raw vertices, building identities or save files are included in these notes.

[Decoder](../tools/saves/decode.mjs) · [Building references](../tools/saves/locations.mjs) · [Manifest verification](../tools/saves/publish.mjs)

Run `node --test tools/saves/*.test.mjs`. The synthetic checks cover two packed rings, opposite windings, the unused sentinel, malformed counts, trailing data, invalid coordinates, degenerate area, failed member hashes, earlier manifest shapes and district references that cannot be resolved.
