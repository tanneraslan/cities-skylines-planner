# One planner across multiple windows

Open **Guide** from the planner header or go to [the local construction guide](http://127.0.0.1:4173/guide). Leave the editor on one screen and the accepted plan on the other. Each window has its own pan, zoom and layer settings. The companion must be running. Both pages observe published saves, so unsaved construction stays out of view.

Select **Fit visible plan** to frame enabled drawings, or choose a drawing to locate it. Plan opacity and the saved-road, railway and contour switches affect the screen. The six plan layer switches and **Include labels** affect all guide downloads. Turning labels off also removes drawing names from the guide JSON files. PNGs contain pin and area names when enabled. Review downloads before sharing.

## Where each responsibility lives

| Concern | Owner | Reuse |
| --- | --- | --- |
| Reading saves, active manifest, asset evidence, proposal validation, history and undo | Node companion and [workspace](../src/workspace.mjs) | All editors and MCP use the same transaction rules. No renderer opens SQLite or the game files. |
| Loading a city, reading status, guarding revisions and retrying safe edits | [Session](../src/session.mjs) | The supplied request function can use loopback HTTP, a test fixture or a future host bridge. A guide session has no commit method. |
| Requests, clipboard, file downloads, image URLs and saved view preferences | [Browser host](../web/host.mjs) | A desktop web window loads the existing site. These functions isolate browser-specific I/O. |
| Terrain, navigation, scale, controls, cubic paths, symbols and label anchors | [Map](../web/map.mjs), [canvas helpers](../web/canvas.mjs), [controls](../web/controls.mjs) | Both windows use one Canvas renderer. The guide and PNG export also share [overlay paint](../web/overlay.mjs). |
| Accepted layer selection, north-up coordinates and ordering | [Scene](../src/scene.mjs) | Editor export, guide window, server API and game-coordinate conversion use a single display model. |
| Tessellation and vertical alignment | [World guide](../src/world-guide.mjs) and [geometry](../src/geometry/) | Node and the browser compile identical XYZ vertices. A future native renderer can draw the resulting lines directly. |

The editor owns drawing tools, hit testing and review interactions. The guide owns a small read-only panel. Both use the same saved terrain. The guide skips lots, zoning, utility, district and saved service data. It only requests the base layers needed by its reader and the accepted scene. The read-only interface is a product boundary. The same local origin also hosts editing APIs, so a guide URL does not grant secure guest access.

## Integration decisions

**Desktop.** Keep one UI codebase. If native tray controls, window persistence or distribution justify Electron, start or attach to one verified local companion, then load the existing editor and guide in separate windows. Restrict navigation and new windows to the configured loopback origin and known routes. Keep Node integration disabled in pages, use context isolation and sandboxing, and expose only narrow capabilities for native actions. Do not expose an arbitrary filesystem, shell, network proxy or IPC dispatcher to the page. See the [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security). No Electron runtime is bundled.

**In game.** Start with the exported drawing file in a disposable profile. The game adapter owns binding to the correct city, projection through the game camera, terrain conformance, clipping, input capture and resource lifetime. Keep spline fitting, vertical interpolation, membership, filtering, approvals and history in the planner. A later editing panel should submit the same revisioned commands as the browser through a narrowly scoped bridge. Reuse browser panels only after checking the UI host's DOM and Canvas support. See the [integration study](../research/overlay.md) and [Paradox code-modding overview](https://www.paradoxinteractive.com/games/cities-skylines-ii/modding/dev-diary-3-code-modding). No game bridge has been built or enabled.

**Hosted use.** Keep the same session and display contracts. A hosted viewer needs a separate authenticated transport and explicit data selection. Never expose the local companion on a public interface. See [private sync](sharing.md).

## Read-only formats

| Output | Contents |
| --- | --- |
| **Export PNG** | Transparent 4096² image over full map bounds. Camera, opacity, base map and handles are excluded. [Calibration](overlay-export.md) |
| **Guide JSON** · `city-guide/1` | Accepted display features in painter order, raw bounds, snapshot and revision. Each feature has a kind, mode, earlier-save flag and optional name. Plan geometry uses [east, south] metres, either points or cubic control chains. Transit keeps the color and stop indices. A vertical design supplies fraction, height and transition controls. |
| **Export XYZ guide** · `city-world-guide/1` | A game-coordinate draw list with [X, Y, Z] metres, shape, color, mode and height source. X is east and Z is minus south. Rings close implicitly. Transit stop indices refer to the original transit vertices. |

The two JSON formats are disposable display files. For backup or editing use **Export** in the editor. Neither display file includes private notes, proposal reasoning, snap targets, source IDs, undo data or mod inventory. Shape and names can still identify a city. A downloaded guide is frozen at its reported revision.

Road and rail vertices follow the shared adaptive arc-length table. Additional samples keep straight sections at most four metres apart and preserve vertical transition boundaries. Ground features use saved terrain including riverbeds. Designed profiles have absolute Y values. Undesigned bridges and tunnels have **null Y** and height source **unknown**. Never substitute zero or assume clearance. Other features retain their original vertices. A native renderer must decide how to drape those segments between vertices. Export stops at 300,000 vertices. Filter layers and export separately for a large plan.

## Local reader protocol

1. Request `GET /api/status` with `X-Planner: 1`. Check the active city and bounds through `GET /api/city`. Keep separate workspace homes for same-name timelines.
2. Request `GET /api/scene` for accepted plan geometry. A native prototype can instead use `GET /api/world-guide?snapshot=…&revision=…` with the exact status pair. These endpoints return all accepted layers with names. The browser applies private display choices locally.
3. A missing or mismatched version on the XYZ endpoint returns HTTP 409. Refresh the active city and version together. Discard incompatible formats, changed bounds and stale responses. A listening port or the custom HTTP header alone does not authenticate a native caller.
4. Cache by workspace, snapshot and revision. Refresh on changes, never per frame. Validate a bridge, a distant junction and an opposite-bank landmark before relying on real-world placement. Independent in-game calibration remains open.

## Regression checks

Run `node --test test/clients.test.mjs` for client isolation, the alternate in-memory request adapter, coordinate orientation, vertical profiles and conflict handling. Run `node scripts/smoke.mjs` for two-window browser checks. The optional `--snapshot` path uses a copied save. It also tests an autosave while an editor drawing is unfinished. Both compare exported images byte for byte and check the live XYZ endpoint against the browser download.
