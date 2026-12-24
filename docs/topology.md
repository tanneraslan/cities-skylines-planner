# Checking junctions

Use [topology.mjs](../src/geometry/topology.mjs) to answer a specific question before accepting a road or railway. Does the proposed lead connect to the intended line, and which end still needs work?

```js
import { inspectTopology, buildTopology } from './src/geometry/topology.mjs'

const options = { focusId: drawing.id, kind: 'rail', radius: 12, limit: 25 }
const report = inspectTopology(city, plan.features, options)
const graph = buildTopology(city, plan.features, options)
```

Pass the loaded city including `network`, `bounds`, `terrain` and `heights`. Network entries use the save decoder's four game XYZ controls in `pts`, plus `kind` and `nodes`. Feature coordinates are `[east, south]` in metres. Node and edge identifiers are local to the current graph. Rebuild after switching saves or changing the plan. Neither function edits the input or writes to disk.

## Interpreting a review

Both functions include saved roads and rails plus accepted alignments. A `focusId` can identify one accepted, draft or review road or rail. Previewing a review temporarily substitutes that proposal for its source. Other drafts, pending alternatives, archived features, pins and areas are excluded. The optional `kind` filter accepts `'road'` or `'rail'`.

`inspectTopology` returns the following fields.

| Field | What to check |
| --- | --- |
| `summary` | `nodes`, `edges`, `components` and `tees` count the entire selected network. `issueCount` and `junctions` count the requested scope before pagination. |
| `connections` | For a focused feature, the start and end each report `status`, `nodeId`, `degree`, `point` and `height`, with `targetId` and `distance` when available. Otherwise the array is empty. |
| `issues` | Endpoint diagnostics for the focused feature or all included plan alignments. Saved-only endpoints never generate suggestions to extend the player's tracks. |
| `junctions` | Nodes of degree three or higher incident to the focused route, or all such nodes when browsing the network. `status` is `saved`, `planned` or `tee`. |

For example, a siding explicitly snapped to a saved curve at one end with a free end at the other produces a result like this, abbreviated for display.

```json
{
  "summary": {"nodes":4,"edges":3,"components":1,"tees":1,"junctions":1,"issueCount":1},
  "connections": [
    {"endpoint":"start","status":"tee","targetId":"base-0","degree":3,"height":100},
    {"endpoint":"end","status":"open","degree":1,"height":null}
  ],
  "issues": [{"endpoint":"end","code":"open"}],
  "junctions": [{"status":"tee","degree":3,"height":100}]
}
```

`offset` and `limit` page the issue and junction arrays independently. Defaults are 0 and 50. The maximum limit is 200. A focus always reports both endpoint statuses, even when an issue is suppressed or on a later page. The default gap search radius is 12 m, adjustable from 0 to 100 m. Set `reportOpen: false` to suppress open warnings. For a deliberate stub, select **Start** or **End** under **Intentional dead ends**. Fitting leaves that end in place and suppresses ordinary open and gap warnings. A confirmed tie must be detached or moved first. Loops cannot have stubs.

The `openEnds` field accepts distinct `start` and `end` entries on roads and railways. Use it on `check_alignment`, `propose_feature` or individual members of `propose_group`. The default inherits intent in endpoint order from a source of the same kind. Set it explicitly when reversing a drawing. An empty array clears inherited intent. The choice is preserved across review, recheck, export, import and undo.

For a focused rail, inspect `connections[].continuations` for the [turn and bearing](rail-trace.md) of each exit. These are computed on the split geometry so both directions of a tee can appear.

| Endpoint status | Suggested action |
| --- | --- |
| `joined`, `tee`, `loop` | Inspect the junction angle and approach. A tee splits a host in the derived graph. A loop returns to the same node. |
| `stub-contact` | An intentional stub touches another alignment. Inspect the join even if the endpoint was excluded from snapping. |
| `open` | Check whether this is an intended terminus. |
| `gap` | A compatible alignment is nearby. Inspect `targetId` and the remaining distance in metres. |
| `unconfirmed` | The endpoint touches an interior without a confirmed snap. Fit a proposal with snapping enabled or leave it disconnected. |
| `stale` | Reconfirm a saved reference after a map change or an edited, removed or mismatched target. |
| `height` | Designed and host centerlines differ by more than 0.25 m at the tie-in. Adjust the endpoint height. |
| `level` | Inspect the local elevation, mode and terrain coverage. |
| `ambiguous` | Several distinct nodes coincide or a proposed join would merge protected nodes. Choose the intended endpoint. |
| `incompatible` | Check the selected road or rail target. |

## How connections are derived

- Saved connectivity follows the node identity within each network kind, including cases where controls stop short of an intersection. Distinct saved node IDs stay distinct at coincident coordinates. In fixtures without IDs, only identical XYZ endpoints of one kind share a node.
- For saved edges, the local deck height comes from the vertical cubic at the nearest horizontal parameter. Terrain is sampled at that position. The planner classifies a deck more than 4 m above terrain as bridge and more than 4 m below as tunnel. Other known heights count as ground. Missing terrain blocks a claimed plan-to-save join. Without profile data, plan-to-plan checks compare the selected crossing modes. With a [design](vertical.md) on either side, compare actual profile heights, saved deck elevations or sampled ground for undesigned ground routes. Unknown elevations block the join. A 25 cm tolerance is used for screening.
- Compatible endpoints within 1 cm can join. A larger search radius only offers suggestions. Interior contacts require an explicit `snaps[0]` or `snaps[1]` target record. Re-evaluation checks the actual endpoint against the current host and the stored snap location. Plan JSON carries snap references. An older export without them requires confirmation at interior contacts. An older snapshot reference is stale even when the new edge has the same index.
- Two lines passing across each other never gain a node solely through intersection. Multiple spurs explicitly sharing one cut become one junction. Repeated cuts on an edge are sorted before de Casteljau subdivision. Both plan controls and saved height controls use the same parameter at each cut.

## Rechecking after an autosave

Choose **Recheck on this save** to resample a drawing without moving a control or changing its review status. The player can undo this operation. A saved snap records the host prefab and its four original XYZ controls. The match requires the same kind and prefab plus a difference under 1 mm per coordinate, in either direction. Reversing a host flips its endpoint label. Node numbers and edge array positions alone cannot identify a host across saves.

A moved or split host, multiple matches, an earlier export that lacks the original curve, and incompatible deck heights require inspection. **Drop ties & recheck** removes the explicit ties after confirmation. Exact endpoint contacts may still appear as automatic joins in the graph. Inspect the new endpoints or fit a replacement route before accepting. A recheck updates only the selected drawing. Linked source sketches remain intact. The agent still cannot accept, recheck or detach anything through MCP.

## After an autosave

**Plans → Check older proposals** previews pending drawings from earlier saves, 25 per page. A route shows its previous and current warning counts and current warning codes. Pins, transit lines and areas receive shape checks only. Revisit access, water and suitability using a region survey. Equal warning counts can still mean different risks.

The preview rematches saved ties on copies. A missing, ambiguous or incompatible connection disables that row and explains why. Review the individual drawing before deciding whether to change it. Selecting **Refresh selected** runs the checks again and records the selected page items in one undoable revision. It keeps all items in review. It cannot drop ties, change coordinates, accept, dismiss or update sources. A newer save, another edit or a failed check cancels the whole write.

MCP can call `review_updates` with an optional `offset` for the same read-only preview. `canRefresh` means the checks ran, including preserving any explicit ties. It makes no claim about constructability. Compare each response's snapshot and revision before combining pages.

## Previewing related proposals

For a pending route in a [review set](proposal-groups.md), **Check route with set** simulates the decision on copies, then computes connectivity and interior crossings against that same network. This includes other roads and rails in the set and excludes the sources they would replace. The operation leaves SQLite and undo history unchanged. Use `network_junctions` with `focusId` and `includeGroup: true` over MCP. The default remains the individual route.

## Full graph and limits

`buildTopology` adds complete `nodes` and `edges` arrays for local graph analysis. Each edge has `id`, `sourceId`, `kind`, `from`, `to`, and horizontal `cubics`. Saved edges also include `heights`, one four-number height row per cubic. A node's `height` and `point` represent the first occurrence of that shared node. Use the incident edge controls for exact geometry at offset junctions. Explicit vertical profiles supply designed heights at planned endpoints and splits. Check intermediate [crossings](crossings.md) separately.

Components are undirected. Connectivity alone cannot establish usable turnouts, legal movements, lane access, train direction, clearance or buildable gradients. A plan's mode does not specify a physical design elevation. Two elevated proposals can still be at different heights. Verify vertical profiles separately. The result size is bounded for inspection, while the in-memory graph still scales with the selected network.

Run `node --test src/geometry/topology.test.mjs` for synthetic coverage of shared nodes, curved tees, local deck heights, coincident decks, gaps, previews and paging.
