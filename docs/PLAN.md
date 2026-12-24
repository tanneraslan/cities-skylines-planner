# Product and delivery plan

## Client architecture

Use the [shared session, map and display formats](clients.md) for each client. The website now includes a second, synchronized construction guide. A desktop shell can use both existing pages. A future game adapter can consume XYZ geometry without fitting curves or computing grade transitions.

## A good first session

**Implementation update.** The current branch adds a [derived junction graph](topology.md), [transit and service maps](transit.md), [lot previews](sites.md), [additional observed save layers](../research/save-coverage.md) and [explicit map sharing with MCP](agent-view.md). The [region survey](region.md) checks saved constraints before drawing. [Building search](building-search.md) works across eligible packages. [Private sharing](sharing.md) is still an offline reference design.

The player saves the game and opens the same city in a browser. They trace a freight lead beside a canal, outline a terminal and write “keep the elevated approach, stay under 1%, leave room for a roundhouse.” The assistant compares options on the actual saved network. Each suggestion includes an explanation, the changed geometry, the assumptions and the remaining checks. Only the player promotes an alternative. The accepted plan remains usable through the next save and can guide construction.

Keep a single present-day map. Former railways, easements, redevelopment boundaries and removed yards are optional contextual layers. Preserve working industry and active tracks separately. There is no need for a historical time slider. Revision history is for safe editing.

## Decisions and evidence

| Decision | Reason and fallback |
| --- | --- |
| Start with a local web companion | A browser alone has limited access to installed data. The Windows process owns local reads, stable snapshots, history and MCP. A synthetic demo supports development without the game. |
| Use a replaceable save adapter | The observed format provides elevation, water, cubic curves and endpoint identity. No external exporter is required for this subset. Verify a new build before trusting changed layouts. Retain the last good snapshot and add documented exporter adapters as needed. [Format study](../research/save-format.md) |
| Keep planned geometry independent of game entities | IDs can change between saves. Store world metres, preserve annotations and match geometry and topology again. Never write a modified save. |
| Let the model reason and the geometry code measure | Derive samples, distances, grades and curve joins deterministically. Agents explain choices and submit proposals. A browser review is required to accept them. [Geometry contracts](../research/geometry.md) |
| Use a documented local inventory adapter | The shared Skyve code and the separate CS II repository explain the playset and package concepts. We found no clear reuse grant for the inspected source. The implementation independently reads observed files and runs no downloaded mod code. [Skyve study](../research/skyve.md) |
| Separate exports from game integration | An image is useful for checking registration. A native extension must wait until coordinate accuracy, input ownership and performance are measured. [Overlay study](../research/overlay.md) |

## Milestones and acceptance gates

### 01 · Local workspace

**Implemented in the prototype.** Atomic versioned snapshots, selection by exact city, a loopback map with relief and contours, persistent plan history, export, offline demo and recovery notes. The map uses the save's terrain over external elevation models so terraforming and made land stay visible.

**Release gate.** Test a fresh Windows checkout with cloud and local saves, a mid-write archive, autosave rotation, a renamed city and two timelines that share a name. Preserve the prior map and all drawings after each failed import. Add a city picker with explicit timeline IDs and a visible last-good snapshot timestamp. Provide an installer or self-contained bundle only after the data and update paths are tested.

### 02 · Sketch to reviewed proposal

**Implemented in the prototype.** Annotations, freehand strokes, polygons, route fitting, movable cubic controls, map selection, warning locations, measured deck profiles, a grade and earthwork feasibility check, proposal review, undo and 21 MCP tools. Technical drawings remain editable. Legacy traces can coexist with exact game curves.

**Implemented.** A derived undirected [graph](topology.md) splits copies of saved and accepted curves at confirmed tees. The inspector flags near misses, height mismatches and [crossings](crossings.md). [Profile editing](vertical.md) supports designed endpoint heights, grade limits, transition curves, cut and fill, water clearance and tunnel cover.

**Implemented.** [Review sets](proposal-groups.md) support a single undo across related decisions. Each pending route can be checked against all sibling proposals before approval.

**Implemented.** Mark either end as an intentional stub and inspect the approach angles at each rail connection. Use [rail traces](rail-trace.md) to check connected saved tracks, sharp turns, steep grades and tight curves.

**Next.** Check directionality, track count and switch feasibility against saved lane data. When the save changes, match candidate edges using nearby endpoints, shape, mode, heading and adjacent edges. Ambiguous changes enter a reconciliation list. Never silently move a design.

The [corridor checker](corridor.md) samples a centerline and both edges and checks wet-span straightness. Extend this to full swept surfaces, dry approaches and clearance envelopes. Let players choose local rules by vehicle and asset. Compare candidates by measured length, grade, new crossings, demolition and land take. A terrain-only slope is a screening value. A deck with missing heights must remain visibly unverified.

**Gate.** A hand-drawn lead can join a selected saved track without a gap. A crossing on a different deck creates no switch. A rejected route leaves its source intact. Replacing a targeted track causes a review. Compare reference points on a curved railway, a ground crossing, a quay and a stacked bridge. Capture performance on a dense network before committing to a spatial index or WebGL renderer.

### 03 · Asset-aware recommendations

**Implemented in the prototype.** Local Paradox Mods package discovery, active-playset status, limited building header reads, save registry comparison, opt-in package previews, a versioned review schema, a [visual review skill](../.agents/skills/cs2-asset-review/SKILL.md) and site pins. This is not a full list of owned content.

**Next.** Index package versions and member IDs incrementally. Add adapters for vanilla, DLC, custom local directories and runtime-generated objects. Associate each observation with its source, version and time. Invalidate stale reviews by version and image hash. Start with player-approved representative images and deduplicate identical fingerprints. Queue ambiguous examples for human correction. Keep thumbnails local unless the player has explicitly selected them for processing. A licensed local model can later process an opt-in queue.

Use hard filters before aesthetic ranking. Verify ownership, playset, dependencies, loaded prefab, unlock, tool rules and buildability separately. Fit the rotated lot, entrance, access track, approach curve, service frontage, slope and water setbacks to the proposed site. Rank remaining alternatives by use, scale, era, materials, neighboring buildings and player preferences. Give a reason for every recommendation and a reason for exclusions. Allow unknown candidates only when labeled. A package cover never proves an individual facade or a legal placement.

**Gate.** Test a rail depot with an oversized lot, a regional pack containing many buildings, disabled content, missing dependencies and ambiguous versions. A candidate may become placement-verified only after runtime validation for a specific save, position and rotation. If those APIs prove unavailable, keep the candidate label.

### 04 · Broader coverage and optional sharing

The local reader recovers [buildings and stops](../research/save-coverage.md), [checked lane paths with waypoint fallback](../research/routepaths.md), [district polygons](../research/districts.md), [painted zoning](../research/landuse.md) and [walk and cycle infrastructure](../research/paths.md). [Standalone power and pipe segments](../research/utilities.md) have independent visibility. Extend coverage to addresses, depot assignments, cargo paths, utility capacity, natural resources and traffic. Track limitations by layer and build. Require reference exports and golden comparisons for each class. Raster imagery and GIS imports need explicit scale, anchor residuals and a visible source label. Keep gameplay coordinates independent of geographic coordinates.

For collaboration use a separate authenticated web deployment. A companion should make outbound requests that upload only approved project records and optionally selected derived map tiles. Keep raw saves, proprietary assets, thumbnails and full playsets out of the hosted database. Give users a payload preview and per-project controls. Store immutable snapshot hashes, versioned drawing operations, conflict copies, retained tombstones and a resumable local outbox. Use project memberships and role checks on every request. Keep authority for acceptance with editors. Revoke devices and shared links, support deletion and restore from export before inviting collaborators. Do not connect a public site directly to the local server.

**Gate.** Verify two offline edits to the same feature fork visibly, a second project cannot access the first, retries are idempotent and network loss cannot destroy the local draft. Measure startup time, memory, pan and zoom latency on representative saves. Include signed release artifacts, dependency review and rollback instructions in release work. No hosted provider is required for the current workflow.

### 05 · In-game overlay and editing, later

**Planning only for the native mod.** First calibrate the accepted-only PNG with three asymmetric landmarks in a disposable city. Record offsets and orientation. Investigate Skyplan vector exchange separately. Prototype read-only world projection before attempting an editor. The game adapter should display accepted, versioned geometry, cull distant work, provide opacity and layer toggles, and pass construction clicks through in trace mode. Preserve explicit heights for stacked roads, bridges and tunnels. Measure frame time, memory, camera rotation and city switches.

Add a small edit panel only after the display passes. Capture input only inside edit mode. Share the revision and proposal protocol, reject stale edits and restore game controls on focus loss, errors and unload. Test unsaved live extraction and placement validation as optional capabilities. No automated construction or direct save patching is planned. [API research and calibration gates](../research/overlay.md)

## How to manage delivery

Use Linear for milestones, open decisions, reproducible observations and verification results. Keep source contracts and tests in the repository. Keep private fixtures and city-specific plans on the player's machine. For each slice record the tracked issue, affected modules, before/after evidence, tests, unsupported cases and the next decision. A local commit does not mean that code has shipped. Repeat save comparisons and runtime checks after game updates.
