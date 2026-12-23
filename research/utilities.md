# TAN-29 · Standalone utility lines

This follow-up to the [zoning survey](landuse.md) adds an independent, read-only layer for saved power lines, cables and pipelines. It is suitable for planning corridors and spotting potential crossings. The importer keeps roads and their service connections separate from standalone lines.

## Interface

`manifest.utilities` contains `{count,power,pipe,path,bytes,sha256}`. Load the JSON array using the same versioned relative-path rules as the [other snapshot members](save-format.md). Its records carry the fields below. A missing member indicates an older or unavailable layer. A present empty array means no supported standalone lines were found.

| Field | Interpretation |
| --- | --- |
| `id` | String starting with `utility-` and a snapshot-local entity number, independent of the network array |
| `kind` | `power` or `pipe` |
| `pts` | Four XYZ cubic Bézier controls as twelve numbers in game metres, identical layout to road and rail curves |
| `nodes` | Two serialized node references within the current snapshot |
| `prefab`, `prefabType` | Resolved internal template name and type |
| `voltage`, `form` | Optional power hints. Recognized names yield high or low voltage and overhead or cable form |
| `contents` | Optional pipe hint. Recognized names yield water, sewage or combined |

Project control points as `[x, -z]` for the planner. Use the saved node references for connectivity within a revision. Keep typed utility IDs independent of road and rail feature numbering. Actual conductor sag, cover depth, structures, offsets, easements and adequate clearances cannot be inferred from these centrelines alone. A crossing on a 2D map does not establish a physical connection.

## Selection rules

1. Require an entity with both `Game.Net.Edge` and `Game.Net.Curve` and a resolved prefab reference. Ignore marker-only and parent-owned entities. Roads, rails and waterways stay in their existing layers.
2. For a power line require a PowerLinePrefab with `Game.Prefabs.PowerLineData` and an edge carrying `Game.Net.ElectricityConnection`. For a pipeline require a PipelinePrefab with `Game.Prefabs.PipelineData` and an edge carrying `Game.Net.WaterPipeConnection`.
3. Decode endpoint references and packed cubic curves through the same strict reader used for the other network edges. Infer display hints only from known internal names. Unsupported names retain the base kind without a guessed voltage, form or contents.

The scope excludes internal building subnets and infrastructure embedded in other networks. Roads frequently have both utility connection tags. Treating those tags as separate utility lines would duplicate road geometry. A sparse map can therefore still have extensive in-game service. Capacity, outage status, water quality, flow direction, pressure and areas served remain unknown.

## Validation

A read-only comparison used the rail-planning save and 36 other compatible local revisions. These counts include repeated infrastructure across save revisions.

| Observation | Result |
| --- | ---: |
| Power segments | 1,938 |
| Pipe segments | 680 |
| Repeated utility endpoint references checked | 2,449 |
| Maximum separation between coordinates at a shared utility node | Under 0.0011 m |
| Duplicate utility IDs in a revision | 0 |
| Utility edges with exact road control-point duplication | 0 |
| Shared utility/road node references in this sample | 0 |

The rail-planning save had 131 high-voltage overhead segments and 545 combined small pipe segments. The other observed names included both high- and low-voltage ground cables and small water pipes. The importer passed verification against a separate output folder and also verified an earlier snapshot without the utility member.

The [classification code](../tools/saves/utilities.mjs) includes no game-specific file paths. The [unit fixtures](../tools/saves/utilities.test.mjs) exercise unknown names, template mismatches, ownership and marker exclusions. The [binary fixture](../tools/saves/save.test.mjs) includes a power line, a pipe and a road with both connection tags, plus a missing-member compatibility check. Run `node --test tools/saves/*.test.mjs`.
