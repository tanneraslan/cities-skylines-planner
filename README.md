# Cities Skylines II Planner

Draw on a map of a saved city, ask a connected agent to review a proposal, and decide which edits to keep. The map, SQLite history and MCP server run on your computer. The planner reads game data and writes only its own workspace.

**Status** — Windows prototype. The demo and local save workflows run today. A hosted account, automatic visual classification and a native game editor are future work. See the [delivery plan](docs/PLAN.md), [technical handoff](docs/HANDOFF.md) and [research](research/save-format.md).

## Run the website

On Windows, extract a complete portable build and double-click **Launch Planner.cmd**. Choose a recent city or an isolated demo. See [Windows startup and recovery](docs/windows.md). A source checkout needs the dependencies below.

Use Node 24 and pnpm. From the root of this checkout, install once.

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

Open [the local planner](http://127.0.0.1:4173). With no imported save, the site shows a fictional Riverport example. It has no local inventory access. Stop with Ctrl+C before starting another server on the same port.

To follow a real city, use its exact case-sensitive name from the save metadata. On Windows the default search starts in the game's local Saves directory.

```powershell
pnpm run live --city "Example City"
```

After a snapshot exists, just run `pnpm run live`. The combined command serves the site, watches for a newer matching save every five seconds, waits for stable input and leaves the previous snapshot available on failure. The browser checks for changes about every 2.4 seconds. Saving in the game is necessary. Use `--dir` to limit the search to one directory or `--file` to track one file. A separate [save CLI](research/save-format.md) can also import a copy once. Do not point the output directory at a game folder.

Use a different `PLANNER_HOME` for separate cities or same-name timelines. Set it **before** starting both the companion and an MCP session. The standalone snapshot CLI uses `--out`, e.g. `--out D:\Planning\SecondCity\city` for a companion whose home is `D:\Planning\SecondCity`. Demo tests force a temporary home.

In live mode, **Pause save imports** stops the companion from looking for new saves. The game keeps autosaving and the editor and guide still share plan changes. **Resume save imports** checks the newest matching save. The control affects all tabs for this companion until the process exits.

## Construction guide

Choose **Guide** to open the [read-only map](http://127.0.0.1:4173/guide) in a second window. The guide follows approvals and undo. Filter accepted layers, locate a drawing and export transparent PNG, guide JSON or game-coordinate XYZ vertices. The [client guide](docs/clients.md) explains how the editor, guide and future native clients share one planner. Game integration remains unverified.

## Try the planning loop

Use **Layers → Compare .cs2map** to step through [differences in road and rail geometry](docs/mapview.md) between your save and an older map archive. The browser keeps the comparison local.

Use the **Transit** tab to sketch routes and stops, isolate a line, explore service sites and compare a CS2MapView export. The [transit guide](docs/transit.md) explains why a tram track, a saved waypoint and a scheduled service are separate layers.

1. Use the hand to pan and select. The wheel zooms around the cursor. Click a saved street or track for its prefab, deck height profile and sampled grade. Map views and layer visibility are local to this browser.
2. Draw freehand or choose a landmark, polygon, road, railway or ruler. Click vertices and press Enter to finish. Shift-drag to pan during a drawing. Backspace removes the last point. Esc cancels. Give the draft a name and a note.
3. Select a sketch, choose a ground, bridge or tunnel alignment, then **Road** or **Rail**. The deterministic fit preserves the source ink. An agent can also submit a different shape and explain why. Select **Edit** to move knots and handles.
4. Review the pink source against the proposed line. Use issue buttons to locate crossings and steep sections. Accept archives the source, dismiss keeps it, and undo restores the prior plan. Direct draft approval is available. Ground samples use a 1% railway and 6% road warning threshold. These are planning assumptions. An elevated deck needs separate engineering.
5. Open **Assets** and search an installed package by name or ID. Narrow by building name or page through members. Preview a local cover on demand or mark a candidate site. Review the [save and package match](docs/inventory-evidence.md) before suggesting a building. Enabled, present in the save registry and placeable are different claims.
6. After another save, select an older drawing and use **Recheck on this save**. It preserves your shape and status. A saved host must match uniquely in 3D for its ties to survive. Check both ends after dropping ties.
7. **Export** saves a portable plan JSON including archived items. **Import** merges new IDs into the current city. **Overlay** downloads a transparent PNG of accepted work for [manual calibration](docs/overlay-export.md).

Open **Map data** at the bottom of **Layers** to see which counts came from the snapshot. You can toggle [saved zoning](research/landuse.md) by land use and select exposed cells to read the zone type. Power and water toggles show [standalone utility alignments](research/utilities.md) with available line types. Supply and capacity remain unknown. The **Layers** tab shows saved [district boundaries](research/districts.md), pedestrian paths and cycle routes when available. Dotted brown paths are for walking, green paths are for cycling and pale dashes on green indicate shared use.

Select a planned road or rail line and choose **Edit vertical profile** to set grade points and smooth transitions. Check the [design and earthwork estimates](docs/vertical.md) before saving. Use **Inspect junctions & crossings** to review [centerline separation](docs/crossings.md) and trace the [derived graph](docs/topology.md). The planner splits confirmed junctions in memory and reports open ends, near misses and possible deck conflicts. The save is unchanged. Open **Shoreline & bridge fit** to check both edges of a [route corridor](docs/corridor.md), the longest wet span and any bends between banks. Dimensions are configurable. On a drawn area, **Find candidates** checks the [local lot and access requirements](docs/sites.md) for a package. A lot preview is an estimate and must be confirmed in game.

## Trace a railway

Open **Layers → Trace saved rail** and click two tracks. Use **Sharpest turn**, **Peak grade** or **Tightest curve** to zoom to each location when available. **Fit path** returns to the full trace. Use **Agent view** to share the endpoints and ask about the route. A [saved rail trace](docs/rail-trace.md) checks physical connectivity. Train direction and switch access still need verification in game.

For a proposed siding, mark its free end under **Intentional dead ends** when drawing or editing. This keeps it in place during fitting. Check the other end under **Inspect junctions & crossings** to see which way a train would have to turn.

## Connect an agent

```powershell
pnpm run connect
codex mcp get city_planner
```

The helper generates an ignored, project-only `.codex/config.toml` with absolute paths. It preserves an existing config and prints a block to merge when needed. Open a fresh trusted project session so it can discover the stdio server. No user-wide config or trust settings are changed. For other clients run `node` with the absolute path to `src/mcp.mjs`. Keep stdout reserved for MCP. Client configuration is covered in [Codex MCP](https://developers.openai.com/codex/mcp/) and [project configuration](https://developers.openai.com/codex/config-basic/).

Use **3D view** to orbit the map with a right drag. Switch between perspective, orthographic and flat views while keeping your current drawing or edit. The 3D view requires WebGL 2.

To show a chat exactly which place you mean, select a drawing or frame the map. Choose **Agent view → Share with MCP → Copy prompt**. Paste the prompt into a connected chat. The [Agent view guide](docs/agent-view.md) covers image sharing, stale views and clearing the local preview.

Select an area and choose **Survey this area** to inspect [terrain, access and utilities](docs/region.md). **Layers → Survey visible area** works without a drawing. **Assets → Buildings** searches eligible packages by [building name, review terms or lot dimensions](docs/building-search.md).

Try *“Find my newest draft called Harbor lead. Check the approaches against saved rail and water, explain the risks, and propose a smoother alternative for review. Keep the elevated main intact.”* For feedback alone, ask the agent to run a read-only check. The [tool guide](docs/HANDOFF.md) gives the coordinate contract and a worked example.

For a larger design, ask the agent to propose the rail lead, terminal area and freight house as [one review set](docs/proposal-groups.md). Open **Plans**, choose an item and click **Show together**. You can decide item by item or accept the whole set with one undo.

When a new save arrives, use **Plans → Check older proposals** to compare warnings and [refresh selected checks](docs/topology.md) in one undoable step. Only the player can refresh proposals. MCP exposes the preview through `review_updates`.

## Verify and protect data

For unattended development on a Windows desktop, run `pnpm run verify:idle`. This checks for Cities II before the unit tests and again before the browser demo. Append `--transit` or `--snapshot` to include the respective local fixtures. `node scripts/verify.mjs --probe` checks process visibility alone. Exit code 2 means verification was deferred because the game was detected or the desktop could not be verified. A phase that has already started can finish. Manual commands below run directly.

```powershell
pnpm test
pnpm run smoke
node scripts/check-renderer.mjs
node scripts/check-camera.mjs
node scripts/smoke.mjs --snapshot
node tools/saves/cli.mjs verify
```

Browser checks use installed Edge on Windows or Playwright Chromium. Set `PLANNER_BROWSER` for another Chromium executable. The renderer check needs WebGL 2. It samples 384 synthetic textured parcels and verifies that a single replacement rebuilds only one draw group. It reads no player data. The last two commands require an existing default snapshot. Browser tests isolate edits and leave private screenshots under `.local`. The optional snapshot test looks for a locally installed Roundhouse example and the legacy city file if present. Do not treat it as a generic fixture for all playsets.

Keep `.local` private, including derived maps, images, catalog reviews, generated browser tests and plans. The site binds only to IPv4 loopback. Do not expose it through a tunnel or port forward. Client-side agent use can send returned text and geometry to the client's model provider. No game login, uploads, hosted database or image transmission are built in.
