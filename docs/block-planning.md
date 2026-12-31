# From a street edge to a row of buildings

Use the companion on a loaded city. An unsaved polygon is enough. This workflow previews a street at a time and leaves the city and game untouched.

1. Call [lot_zones](frontage-detection.md) and choose a returned frontage. Inspect the evidence and the map before trusting a road estimate.
2. Call [building_facets](building-search.md) for the current playset. Choose specific group IDs or entire package IDs. Mix groups from several packs with `filters.groups` and `filters.collections`.
3. Call `plan_block` over MCP. Copy `start`, `end`, `side`, `depth` and `polygon` from the zone. Include the snapshot and revision returned by the frontage check. An example with an illustrative manual property line follows.

```json
{
  "start": [0, 0], "end": [96, 0], "side": "right", "depth": 4,
  "polygon": [[0, 0], [96, 0], [96, 32], [0, 32]],
  "character": "brick storefront",
  "mix": {"uses": {"mixed": 3, "commercial": 1}}
}
```

The directed line uses east and south metres. Depth is in 8 m cells. Setback uses metres. Each row holds up to 12 buildings. A row can contain different widths and shallower buildings. Check each lot's `plot` against its nominal building `outline`. The first two points of each outline indicate the proposed front.

## Shape a street

In **Lots**, drag a corner, hold an edge to add a corner, or right-click a corner to remove it. Escape during a drag restores the previous outline. These gestures work while sketching a lot polygon or editing a plan area. Finish the outline to detect streets. Hover over a proposed building to see its name, source, lot dimensions and pin state.

**Gap** (`spacingM`) reserves space between neighboring game lots in half-metre increments. Zero allows adjacent lots to touch. When the gap is clear and at most 8 m wide, the parcel preview divides it evenly into side yards. This keeps the building positions and game lot dimensions unchanged. Wider breaks, obstructions, manually moved buildings and reshaped rows keep their original gaps.

**Setback** (`setback`) measures from the selected edge to the front of the game lot. A building can have additional yard space inside its lot. An estimated street edge may differ from the curb. Leave enough depth for the front yard when drawing a polygon.

Try zero gap for an attached street, then try a narrow detached home with 2.5 m between lots and 3.5 m of setback. These values are examples. A five-metre setback on a curved street needs room for both the house and the yard. Automatic street detection uses short straight frontages around a bend. Check driveways and the remaining wedges between lots.

The US references cover different design questions. [Philadelphia’s rowhouse manual](https://phila.gov/media/20190521124726/Philadelphia_Rowhouse_Manual.pdf) describes shared party walls. [New Orleans’ design guidelines](https://nola.gov/nola/media/VCC/Documents/Design%20Guidelines/VCC-Design-Guidelines_Compressed.pdf#page=24) illustrate the relationship between shotgun houses and long narrow lots. [Milwaukee’s neighborhood house standards](https://city.milwaukee.gov/ImageLibrary/Groups/cityDCD/realestate/CommercialBldgsforSale/Neighborhood-House-Design-Stds-Rev-July-3-2024.pdf) suggest looking at adjacent setbacks and usable side yards. [Gwinnett County’s diagrams](https://www.gwinnettcounty.gov/static/upload/pnd/Code/udo-illustrations-amended-oct-2025.pdf#page=10) distinguish frontage on a cul-de-sac from width at the setback. The planner currently checks straight strips. A curved setback can create more usable width than these estimates show.

Only eligible infill participates. Use and collection weights are relative targets among the specified choices. To balance neighboring streets, supply up to 128 nearby asset IDs in `nearby`, once per existing lot. For a weighted blend of groups and whole packs use `mix.groups` with IDs from either list. A specific group takes priority when its entire pack is also selected. A strict `use` or floor cap can leave gaps. The floor cap requires a stated count in the prefab name.

## Keep the right things when shuffling

Merge the returned `nextShuffle` into the same geometry and preference inputs. It carries the next variant, snapshot, revision, previous addresses, pins and property locks. Start each new shuffle with that latest state. Leave out any temporary selection from the previous request.

- To replace just one building, pass `selectedOffsets` containing its exact `offsetM` from the last result. For several buildings pass all their offsets. The geometry of the other lots, existing gaps and every lot's dimensions stay fixed. Neighbors are free to change on the next full shuffle.
- To keep a building across shuffles, copy its entry from `previous` into `pinned`.
- To keep some traits and allow other changes, copy the same entry into `locks` and add `fields`, for example `["package","density","frontage"]`. Supported fields are `package`, `group`, `zone`, `use`, `density`, `frontage` and `size`. A full shuffle can change a partially locked building's size unless you lock it too.
- If a package version or the plan changed, reopen the block. Check warnings for unmatched locks and sites with no alternative.

## Review

The local companion reads supported meshes from installed game content and enabled packages. Area previews prefer a linked lower-detail mesh and small base-color textures. **Study colors** indicate simplified materials. **Estimated boxes** are selectable placeholders. The model count describes geometry coverage, not placement eligibility. After a playset change the planner rechecks the visible models and thumbnails while keeping your selections.

For an agent review, set `includeImage: true` on `plan_block` to request a street and roof study of the selected row. This sends the rendered image to the requesting MCP client. The default response has no image. Keep props, terrain, clearances and exact materials on the in-game checklist.

Choose **Lots** and trace around a block, including its street edges. Close the outline, then use **Frontage priority** to give one street the corners. The first street fills automatically. **Fill all zones** previews the rest in the same view. Switch to 3D to inspect the block. When a model is missing, a selectable box shows its estimated volume.

Click a lot to select it. Shift-click adds to the selection across streets. Ctrl-click or Cmd-click pins a building. **Keep** locks individual properties. **Shuffle selected** leaves the remaining addresses alone. **Pause** or Escape keeps your work in the current tab while you use another tool. Choose **Resume lots** before reloading or changing cities. **Review street** sends the active row to the plan for review.

In **Assets → Buildings**, turn on **Show previews** to browse visible matches without losing your filters or edits. For downloaded packs the planner checks the enabled version and exact building. **Building preview** is its linked icon. **Package cover** can represent a whole collection. An unavailable picture does not rule out a candidate. The same labels appear on saved pins. Local artwork stays out of the plan.

Use **Fit building pins** in Layers or Plans to frame the full parcels. In the flat view, zoom in and select anywhere inside a drawn parcel. In perspective or orthographic view, point at a roof or facade to inspect the corresponding pin. The gold edge marks proposed frontage only where a direction was supplied. Heights are schematic and parcel bounds describe the declared lot. Verify the actual structure in game.

Select a saved building pin with known lot dimensions. Drag the building to move it, or drag its gold handle to rotate it about its center. Hold Shift while moving to slide parallel to its current frontage, or while turning to snap to 15° increments. Escape during a drag cancels that gesture. **Save changes** commits the adjustments together for one undo. Editing a pending review member separates it from group approval. Recheck neighboring lots and street access after moving a building. These edits affect the plan only.

When you release a building, the planner warns about overlapping active building pins or water under the lot. Touching party walls are allowed. A saved city's existing structures, roads, utility connections and zoning still need a separate check.

Use **Copy IDs** in the inspector for the exact package, version and member identity. Hiding the building pin layer also removes these targets from map selection.

Rectangular lots work without extensions. A registered Unsquare adapter can check distorted lots along a convex boundary. Inspect `fitMode` and the warnings. Adjusted shapes are preview only. Road and track checks use saved centerlines. Verify access, grade, water and any corner requirement in game.

`plan_block` reads the catalog and returns a preview. Only after the player requests proposals should an agent send the returned `submission` to its designated review tool. If absent, resolve the flagged sites first. Approval in the planner does not place game objects.

For clients, POST to `/api/block-plan` using JSON with `snapshot`, `revision` and `options`, plus `X-Planner: 1`. Put the row inputs inside `options`. A stale request returns HTTP 409. The response includes the proposed planner action for separate review, with no automatic save.
