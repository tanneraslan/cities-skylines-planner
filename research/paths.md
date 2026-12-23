# TAN-29 · Saved walking and cycling infrastructure

The local decoder exports separate walking, cycling and shared-use paths. It also identifies roads carrying a recognized bicycle lane and pedestrian-priority streets. Geometries are the saved network centrelines. These are infrastructure observations. They do not establish public access, permitted movements or connected routes.

## Snapshot contract

- `manifest.paths` has `count, walk, cycle, shared, path, bytes, sha256`. As with other [snapshot members](save-format.md), load the file from the manifest's versioned relative path. Existing v1 snapshots without this member remain readable. An absent member means the layer is unavailable. A present empty array means the supported filters found no qualifying edges.
- Each entry has `kind` (`walk`, `cycle`, or `shared`), `pts` (four XYZ cubic control points flattened to twelve values in game metres), `nodes` (the two snapshot-local endpoint references), `prefab`, and `prefabType`. Transform each control to `[x, -z]` for the plan.
- `network.json` continues to carry the only road geometries. A road may now have `cycle: true` or `pedestrian: true`. Use those optional flags to highlight the underlying road in the corresponding map layer. The cycle flag confirms an observed longitudinal bicycle lane somewhere on the segment. It makes no claim about which side, direction, separation from traffic or continuity. Pedestrian streets can also carry transit or service vehicles.
- An updated decoder namespace prevents a repeat import of an earlier source from silently reusing a snapshot without these fields.

## How the classification was checked

The observed edge archetypes lacked an unambiguous pedestrian or bicycle edge tag. The decoder follows `Game.Common.Owner` from a longitudinal `Game.Net.Lane` with `Game.Net.EdgeLane` to the owning entity and resolves its lane prefab. It requires both a matching lane component and a recognized physical lane template.

| Observation | Interpretation |
| --- | --- |
| PedestrianLane with a recognized pedestrian, tiled, pavement or fishing lane | Walking evidence |
| CarLane with a Bicycle Path Lane or Bicycle Drive Lane | Cycling evidence |
| Both on the same freestanding path edge | Shared-use infrastructure |
| NodeLane, parking, paint or invisible connector only | Insufficient evidence |

A path must also reference a PathwayPrefab with a path or bridge name. Marker-only and parent-owned edges, invisible access links, piers, quays, harbor and marina networks are excluded. This avoids labeling building internals and vehicle service links as public paths. The tradeoff is that paths belonging to a park complex and waterfront promenades may be omitted. Roads with ordinary sidewalks are common. Only the observed Pedestrian Street and Pedestrian Street Small road prefabs receive a pedestrian-street flag when a walking lane is also present.

## Read-only survey

The supported sample includes 36 populated save files, several from the same cities. Repeated infrastructure appears once per revision. These counts are segment observations, not unique city features.

| Sample | Walk | Cycle | Shared | Roads with cycle lanes | Pedestrian streets |
| --- | ---: | ---: | ---: | ---: | ---: |
| Populated A | 729 | 19 | 23 | 350 | 41 |
| Populated B | 83 | 0 | 46 | 153 | 18 |
| Populated C | 10 | 0 | 23 | 29 | 0 |
| All 36 revisions | 7,859 | 285 | 1,541 | 6,866 | 792 |

In the first example 52 additional road edges had only an invisible bicycle connector among bike-related lane names. The physical-lane test excluded them. Bike drawbridges in that file carried both a pedestrian and a bicycle lane, so the decoder correctly treated those segments as shared. The rail-planning save contained no qualifying freestanding paths. Unrecognized custom lane names can be false negatives. Do not infer that walking or cycling is impossible on unmarked edges.

## Registry equality groups

This revision also provides a local `originGroup` integer on each registry record and its corresponding mapped places. Equal nonzero 16-byte registry tokens get the same ordinal in first-occurrence order. All-zero tokens or missing references map to null. The private rail-planning import had 1,609 records distributed over 457 such groups. Only ordinals are serialized. The underlying token is never written to the snapshot.

Group numbers reset with every import. They cannot link records across saves or prove pack ownership, active playset membership or availability. A player-facing attribution needs independent local inventory evidence. See [places](save-coverage.md) for the related lot and transform fields.

The [lane classifier](../tools/saves/paths.mjs), [binary decoder](../tools/saves/decode.mjs) and [publication code](../tools/saves/publish.mjs) are covered by `node --test tools/saves/*.test.mjs`. Fixtures exercise positive and negative lane evidence, road flags, ordinal reset, propagation to placed entities and compatibility with earlier manifests.
