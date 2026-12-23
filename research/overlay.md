# From the web planner to an in-game construction guide

**Scope.** This is a design and compatibility study. No mod was installed, built, loaded or published. No game files were changed. The upstream interfaces below are implementation examples. Compatibility with the player's exact game build and playset remains untested.

## Suggested sequence

| Step | Player experience | Gate to move forward |
| --- | --- | --- |
| 1. Transparent PNG | Export accepted corridors and landmarks from the planner and use Image Overlay for tracing | A known bridge, a distant junction and a point on the opposite bank align at once |
| 2. World-coordinate SVG | Optionally exchange editable vector guides with Skyplan | Preserve elevations and direction on a test curve and produce a visible loss report on import |
| 3. Native read-only display | Toggle the latest accepted plan in game without changing tools or reopening a file | Correct alignment while panning, rotating, zooming and changing cities, with measured frame costs |
| 4. Native editor | Open the planner in game, add a sketch or annotation and review it on the desktop | Revision checks, conflict handling, reliable input capture and undo work across both views |
| 5. Optional live snapshot | See unsaved construction, selected prefabs and current terrain in the planner | Same coordinate contract as the save reader, with explicit provenance and a reproducible comparison test |

Keep plan geometry, feature status and revision history in the existing planner. Any adapter can be disabled without losing the plan. Automatic road, track, asset placement and save rewriting are outside this design.

## First deliverable · transparent PNG

Image Overlay's author documents a folder of PNGs, in-game refresh, a default centered 14,336 m extent, adjustable opacity, position, rotation, elevation and terrain conformance. Non-square images stretch. The documented maximum dimension is 16,384 px. This matches the observed vanilla bounds in [our save reader](save-format.md). [Image Overlay user guide](https://github.com/algernon-A/ImageOverlay/blob/master/README.md)

- Render a fresh square canvas from the actual plan bounds, independent of browser zoom, viewport size, map rotation, device scale and selection. Default to only accepted features on a transparent background. Offer separate exports for rail, roads, land reservations and landmarks. Make review overlays visibly distinct and opt-in. Avoid background maps, account details, notes and tool controls.
- The planner uses `[east, south]` in metres from map centre. Raw game coordinates are `[x, elevation, z]`, with `x = east` and `z = -south`. The north-up image position is `u = (east - minX) × N / width`, `v = (south + maxZ) × N / height`. For the observed map, centre maps to `[N/2,N/2]`. Use the transform in [spatial.mjs](../src/spatial.mjs) as the reference. Export Béziers directly. Do not invert the vertical axis twice.
- Start at 4096², equivalent to 3.5 m per pixel and 64 MiB of RGBA pixels before upload. Offer 8192² at 1.75 m per pixel and 256 MiB as a higher-detail option. A 16,384² RGBA surface alone is 1 GiB. Check browser canvas limits, texture caps and available memory first. Choose minimum visible stroke widths and use paired marks or dashed outlines for elevated and tunnel sections.
- Produce a downloaded PNG and optional separate sidecar containing the bounds, snapshot ID, plan revision, chosen features and pixel convention. Keep manual import as the first test. The documented game folder is `%USERPROFILE%\AppData\LocalLow\Colossal Order\Cities Skylines II\Overlays`. Refresh files in the mod, select the image and adjust opacity. Test a new filename each revision before relying on refresh of an overwritten file. A future local companion could offer explicit opt-in copying. [Image Overlay instructions](https://github.com/algernon-A/ImageOverlay/blob/master/README.md)
- First render asymmetric calibration marks at the river mouth, a southern rail turnout and an eastern road junction. Compare top-down alignment before adjusting rotation or offsets. Proposed acceptance target is a residual under one source pixel at each mark. Then try an oblique view with terrain conformance. A flat image cannot distinguish overlapping decks. Use elevation badges on the PNG and keep the 3D profile in the planner.

## Optional interchange · Skyplan

A separate beta mod already offers vector drawing, layers, snapping, SVG exchange and per-city persistence. Its upstream source makes a targeted converter worth testing. This does not establish availability for any specific game patch. Keep the integration optional and implement the file contract independently. [Skyplan project](https://github.com/aous-afk/skyplan)

| Upstream observation | Proposed converter |
| --- | --- |
| The [SVG writer](https://github.com/aous-afk/skyplan/blob/main/Skyplan.Persistence/SVGExporter.cs) writes world XZ directly into SVG coordinates, with elevations separate | Output `(east,-south)` in metres. Distinguish this export from a normal north-up SVG for printing. Use explicit world values instead of a group transform |
| The [SVG reader](https://github.com/aous-afk/skyplan/blob/main/Skyplan.Persistence/SVGImporter.cs) handles path, polygon, circle and text elements and reassigns shape IDs | Map routes to unfilled paths, areas to polygons, pins to circles with optional labels. Keep an external ID map and import revisions as drafts for review |
| The [path parser](https://github.com/aous-afk/skyplan/blob/main/Skyplan.Persistence/Helpers/SvgPathParser.cs) approximates cubic paths with quadratics using a 0.5-unit tolerance and a bounded recursion depth | Retain the original planner cubics. For explicit heights, adaptively split curves into compatible quadratics or polylines before writing, then provide one `data-y` per anchor and one `data-handle-y` per quadratic control |
| The [persistence system](https://github.com/aous-afk/skyplan/blob/main/Skyplan/Systems/PlanPersistenceSystem.cs) uses per-city files | Use a user-chosen export file. Leave the mod's own storage alone. A city name alone cannot distinguish branches of the same city |

Treat external SVG as data. Use a strict geometry and text allowlist, reject external references, scripts, DTDs and embedded resources, cap element counts and input sizes, and avoid inserting external markup into the DOM. Report skipped shapes, inferred heights, style substitutions and maximum curve deviation before accepting an import. Preserve the canonical planner copy of review notes, constraints and full-precision geometry.

## Native mod design

Paradox describes a managed modding toolchain, a generated .NET project, post-processing and registering systems in the game update loop. It also warns that signatures and dependencies change with updates. Use the installed build's generated project and current declarations as the source of truth. Prefer independent systems and avoid patches to construction logic. [Official code modding diary](https://www.paradoxinteractive.com/games/cities-skylines-ii/modding/dev-diary-3-code-modding)

### Integration boundary

1. **Desktop publishes.** A future local exporter reads [workspace state](../src/workspace.mjs). Write a versioned projection of the selected layers and an atomic manifest in a dedicated, explicitly paired exchange folder. Include a stable project ID, game profile alias, bounds, snapshot ID, plan revision, coordinate convention, layer styles, feature IDs, status, route mode and cubic controls. Omit inventory, account IDs, raw saves, notes and unrelated layers by default. The planner's current model is 2D with ground, bridge and tunnel modes. Add optional per-anchor or profile elevations before promising 3D deck fidelity.
2. **Game displays.** Load a bounded, validated document off the hot render path. Verify project pairing and bounds on city load. Swap immutable geometry on the game thread. Stop subscriptions and clear cached features on unload. A stale or malformed update leaves the previous view visible with a warning. Hide a mismatched city until explicitly paired. The mod can operate offline using the last valid document.
3. **Game sends edits.** Store each intended change in a separate, uniquely named file with schema version, project ID, request ID, expected snapshot and revision. The desktop validates it through the normal planner action path, tracks processed request IDs and emits an acknowledgement. Reject duplicate or stale changes without mutating the plan. Offer rebase or a new draft if the city changed. Keep planner SQLite ownership on the desktop. No embedded remote page, exposed MCP port or cloud account is required.
4. **Optional live feed.** A separate read-only game system can sample exposed net curves, endpoints, building transforms, prefabs and terrain after stable update phases. Start with a manual selection export. Then batch changed geometry per area and test against a saved copy. Label live and saved observations separately. Keep the desktop save reader available when the game is closed.

### UI and rendering

An upstream example registers a drawing system during UI updates, mounts a UI component in the game's module registry and exchanges state and tool events through bindings. Its drawing code projects world positions into the overlay and converts pointer coordinates back to world positions. These are concrete patterns to verify against the target game. [System registration](https://github.com/aous-afk/skyplan/blob/main/Skyplan/Mod.cs), [UI entry](https://github.com/aous-afk/skyplan/blob/main/SkyPlanUI/src/index.tsx), [bindings and drawing](https://github.com/aous-afk/skyplan/blob/main/Skyplan/Systems/DrawingSystem.cs)

- Give the player a remappable toggle, opacity slider and layer picker. Keep construction clicks available in trace mode. Capture world clicks only during explicit editing and restore controls on Escape, focus loss, tool changes, city unload and errors.
- Prototype a small bundled panel backed by a `UISystemBase` with `ValueBinding` for compact state and `TriggerBinding` for user actions. Keep the game UI adapter separate from browser-only storage, DOM dependencies and MCP. Confirm which UI components, fonts and graphics primitives actually render in the installed game.
- Start with camera-projected SVG for selected guides and labels. Sample 3D routes adaptively before projecting. Clip segments near the camera and hide geometry outside the frustum. Ground routes follow sampled terrain. Bridges and tunnels require explicit elevations or a visibly approximate fallback. Offer a separate through-terrain mode and measure parallax at steep camera angles.
- Cache world geometry by feature revision. Cull by visible bounds, simplify distant lines, cap label counts and only send changed visible data. If per-frame UI transfer is expensive, prototype game-side line rendering after verifying available draw APIs. Measure both with a dense yard and all guide layers active. Limit background work when hidden.

## Other export options and unresolved questions

CS2MapView describes a distinct in-game exporter that creates a file for a Windows viewer. Its repository lists a v0.1.1 release. Treat `.cs2map` as an optional import or comparison fixture once a compatible export is available. The project provides no evidence here that the exporter works with the current installation or opens raw saves directly. [Upstream instructions](https://github.com/gansaku/CS2MapView/blob/main/README.md), [release history](https://github.com/gansaku/CS2MapView/releases)

Before committing to a native implementation, test the exact game version and mod combination in a disposable profile. Record the versions, mapping errors, input conflicts, time to load a plan, p95 frame-time change while moving the camera, memory growth after repeated toggles and behaviour after a city reload. Include changed coastlines, a bridge directly above another route, a tunnel, a sloped rail approach, a save rename, two same-name timelines and a malformed exchange file. Confirm the game accepts the projected UI, file location and rendering approach before promising a transparent, editable whole-map overlay.
