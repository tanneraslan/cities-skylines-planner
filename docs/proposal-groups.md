# Review a coordinated plan

Try asking a connected agent

> Look at my shared view. Preserve both original rail approaches and the elevated track. Survey dry sites with road access. Propose a freight lead below 1% grade, a terminal footprint and a freight house pin together. Use one review set. If there is no feasible alignment, tell me why before proposing it.

Open **Plans**. Select any of the proposed drawings and choose **Show together** to frame all of them. The inspector lists their names, types, older snapshots, route warning counts and proposed replacements. Select any member to inspect its rationale or check its geometry. The search field also finds sets by title.

Select a proposed road or rail and choose **Check route with set**. This previews that route against every change in the set, including the removal of replaced alignments. **Inspect junctions & crossings** remains available to compare the individual proposal. Both controls use the crossing clearance field. Check each proposed route separately to cover the set.

- **Accept all** archives replaced drawings and dismisses competing proposals for those sources. **Dismiss all** leaves the sources untouched. A confirmation precedes either operation. One undo restores the entire review.
- Individual decisions remain available. Editing, removing or resolving one item leaves the rest for individual review. Undo that change to restore whole-set controls.
- Recheck older items on the latest save before accepting. If a source or tied target has changed, revisit the affected alignment. The server rejects stale decisions without applying a partial set.

## MCP contract

Call `planner_context` first. Inspect the area, check relevant alignments, and use `propose_group` once for a single coordinated design. Use separate requests for mutually exclusive alternatives. Each item follows `propose_feature` without its own revision or snapshot. An illustrative request on a synthetic map follows.

```json
{
  "snapshot": "replace-with-current-snapshot",
  "revision": 4,
  "title": "Harbor freight district",
  "items": [
    {"kind":"rail","name":"Freight lead","points":[[0,0],[120,0],[260,25]],"radius":0,"reason":"Reserve a lead along the loading side."},
    {"kind":"area","name":"Warehouse site","points":[[10,45],[220,45],[220,130],[10,130]],"reason":"Separate the truck apron from the lead."},
    {"kind":"pin","name":"Freight house","points":[[30,65]],"reason":"Mark the western entrance."}
  ]
}
```

Coordinates use [east, south] in metres. There must be 2–12 members. A source ID may occur only once. Supply a source only when the member should replace that drawing on acceptance. Points for a new landmark or site preserve the original sketch.

Each member fits against the same saved and accepted network excluding routes that the set would retire. Members do not snap to other pending members. Use identical endpoints for intended new joins. Call `network_junctions` with the pending route ID as `focusId` and `includeGroup: true` for a read-only preview. A stale or incomplete set raises an error. The result includes the set ID and ordered members in `scenario`. Verify intended endpoint degrees and check interior crossing heights separately. Grade, water and other warnings are advisory. Acceptance saves a design in the planner and never builds in the game.

The result includes a group ID, ordered member IDs, statuses and route warning counts. Use `get_drawing` to inspect details. If a reply is lost, look for the group with `planner_context` filtered to review before submitting again. Group submission and each whole-set decision are separate, atomic history entries. MCP has no approval or dismissal tool.
