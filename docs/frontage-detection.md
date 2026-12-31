# Choosing the street for a block

Call `lot_zones` over MCP with an unsaved polygon or a current area ID. This read-only check needs no neighborhood record. The numbers below select a three-by-three patch of saved cells on the demo map.

```json
{
  "points": [[-912,788],[-888,788],[-888,812],[-912,812]],
  "depth": 3,
  "frontageMode": "saved"
}
```

Use unprojected map coordinates in metres, east then south. Provide 3–512 points or replace `points` with `areaId`. A current draft or accepted area can supply optional building preferences. Depth is a maximum in 8 m cells and defaults to four. Strips may step down in depth along an irregular boundary.

| Mode | How the planner looks for a frontage |
| --- | --- |
| `auto` | Use the saved grid when present, even if a street has missing cells. Face street can explicitly select a road estimate. A legacy snapshot can supply both paint and estimates. |
| `saved` | Require continuous recorded cells. Return no strips if none qualify. |
| `estimated` | Ignore zoning data. Try saved street curves and then the drawn boundary. |

Check `evidence` on each zone and orientation. A snapshot can have a grid even when a particular strip is an estimate. Only `saved-grid` represents the full saved cell data. Older `painted-cells` omit unpainted space. Check `road-estimate` against the curb and check `boundary` for actual street access. None guarantees game placement.

If the saved grid skips a full cell in the middle of a usable curb, the automatic layout keeps the gap. **Face street** offers the full curb as a custom estimate. Selecting it still respects physical obstructions. Choose `saved` to restrict both the layout and street choices to recorded cells.

## Corner lots

1. Read `orientations` before choosing a street. A short side may have lost the corner to the longer street in the default layout.
2. Send the same request with `preferred` set to the chosen orientation's `[start, end]`. The planner allocates that frontage first, then clips the other rows around it. Check `preferred` on returned zones and read `warnings`.
3. Use each zone's first polygon edge as its frontage. The interior lies on the right in map coordinates. The back edge can be angled. Inspect the actual polygon before fitting a building.

## Local companion

Read `GET /api/plan` and send `POST /api/lot-zones` with the current `snapshot`, `revision` and the above parameters under `options`. Include `X-Planner: 1` on both requests and `Content-Type: application/json` on the POST. On HTTP 409 refresh the map and recheck the selected area. Discard a response if its snapshot or revision no longer matches the view. Neither a preview nor a request to prioritize a street edits the plan.
