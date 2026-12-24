# Trace saved rail

For a port lead, try the first track at the dock and a mainline segment beyond the yard. Zoom in before choosing tracks that run close together.

1. Under **Layers**, choose **Trace saved rail**, then click the departure and arrival tracks. This picker targets saved rail even when other layers overlap it. You can also select a saved track and choose **Trace from here**.
2. Read the path length and junction count. Select **Sharpest turn**, **Peak grade** or **Tightest curve** to inspect each location if measured. **Fit path** shows the whole route again.
3. Use **Agent view** to share the path. Ask which joins would require a reversal or an additional connecting curve. The other client can reproduce the trace even if the preview shows only one bend.

The trace is temporary. It writes nothing to the plan or game. Use [junction inspection](topology.md) to test a proposed lead against the saved tracks.

## Reproduce a path in MCP

Call `get_map_view` and check that `shared.snapshot` equals `currentSnapshot`. If the focus is a rail trace, pass `shared.snapshot`, `shared.focus.fromId` and `shared.focus.toId` to `trace_rail`. Alternatively, find tracks with `map_window` using `layer: "rails"` and a plan-coordinate bounding box. Both segment IDs must come from the same snapshot. After a save change, locate the tracks again using the area and controls.

```js
// Input assembled from two map_window segments on the same snapshot.
const request = { snapshot, fromId: departure.id, toId: arrival.id, offset: 0, limit: 50 }
```

- Omit `toId` to inspect only the departure track. Each endpoint in `connections` includes a degree and up to 12 continuations. Check `continuationCount` for the full count.
- With two tracks, `connected: false` and an empty path indicate separate components. On success, `length` is in horizontal metres, and `junctionCount` counts traversed joins of degree three or greater.
- Only `path` is paginated. Read until `offset + path.length` reaches `total`. The extrema describe the whole path. Each step identifies its segment, traversal orientation and length. From the second step onward, `entry` describes the joining node.

## What the measurements mean

The browser and MCP use [the same trace function](../src/rail-trace.mjs). Dijkstra's algorithm follows undirected rail edges by horizontal length. Both selected segments count in full, including when selected near their tips. Selecting the same segment twice counts it once. A shared saved node ID can span a small gap in the controls. No extra length or slope is invented across that gap. When IDs are missing, only exact XYZ endpoint matches can connect. `fallbackCount` reports those joins. Tracks crossing at different levels stay separate unless the save identifies a common node.

`largestTurn` is the greatest horizontal deflection at a join. A straight continuation is 0°, a right angle is 90° and doubling back is 180°. Bearings point along the exit clockwise from north. The first nonzero control vector from each end supplies its tangent. An undefined tangent cannot establish a turn. A large deflection may indicate a route a train cannot take directly.

`steepest` uses absolute grade in percent. The 1% highlight is a planning preference. `tightest` uses horizontal radius in metres. Both are sampled separately on each saved cubic, using its actual deck heights even on elevated structures. A straight track may have no finite radius. Check `unknownGrades` for unreadable segments. These estimates do not establish operating direction, turnout access, clearance or train performance.

Run `node --test test/rail-trace.test.mjs src/geometry/topology.test.mjs test/mcp.test.mjs` to exercise the shared code.
