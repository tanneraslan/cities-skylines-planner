# Local CS II inventory and landmark evidence

A planner can find an installed rail depot, identify the building inside its package and compare its declared lot with a sketch. **Being present in an active playset does not guarantee that a player can place the depot.** The local reader keeps these signals separate so the assistant can explain what it saw.

## What Skyve and Paradox establish

- Paradox documents mod management and region packs. Its launcher announcement distinguishes active playsets, missing downloads and off-disk lists. These are useful concepts for a reader. The announcement describes intended behavior, without promising a stable cache format. [Modding overview](https://www.paradoxinteractive.com/games/cities-skylines-ii/modding) · [Launcher and playset changes](https://www.paradoxinteractive.com/games/cities-skylines-ii/news/expanding-the-modding-tools)
- Skyve splits shared interfaces from its game-specific implementation. The CS II service configures the mod root, asks the SDK for the active playset ID and lists playset entries. Its project references sibling Paradox SDK projects. These are evidence of how Skyve integrates, with no public SDK access established for this app. [Shared project](https://github.com/JadHajjar/Skyve/blob/bf46f58701ff5fce1706da432c608cf6bf6fdec4/README.md) · [Playset interface](https://github.com/JadHajjar/Skyve/blob/bf46f58701ff5fce1706da432c608cf6bf6fdec4/Skyve.Domain/Systems/IPlaysetManager.cs) · [Cache root](https://github.com/JadHajjar/Skyve-CS2/blob/079de7a69a7065a8c0e52a0f34bb0522c4c49c38/Skyve.Systems.CS2/Services/WorkshopService.cs#L171) · [Playset calls](https://github.com/JadHajjar/Skyve-CS2/blob/079de7a69a7065a8c0e52a0f34bb0522c4c49c38/Skyve.Systems.CS2/Services/WorkshopService.cs#L835-L854) · [Project references](https://github.com/JadHajjar/Skyve-CS2/blob/079de7a69a7065a8c0e52a0f34bb0522c4c49c38/Skyve.Systems.CS2/Skyve.Systems.CS2.csproj#L23-L25)
- Skyve inspects package archives and handles DLC separately. The reader therefore uses local files to find building candidates and leaves entitlement unresolved. [Asset utility](https://github.com/JadHajjar/Skyve-CS2/blob/079de7a69a7065a8c0e52a0f34bb0522c4c49c38/Skyve.Systems.CS2/Utilities/AssetsUtil.cs#L53-L145) · [DLC manager](https://github.com/JadHajjar/Skyve-CS2/blob/079de7a69a7065a8c0e52a0f34bb0522c4c49c38/Skyve.Systems.CS2/Managers/DlcManager.cs#L36-L65)
- I found no redistribution license in either of the examined revisions. The planner uses an independently written reader based on observed local file structures. It imports no Skyve source, SDK, credentials or proprietary game code. Check permissions before incorporating upstream code. [GitHub guidance on unlicensed repositories](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)

## Run the reader

Node 24 is sufficient. The inventory module has no network requests, game writes or process hooks. It never executes installed mods. Windows defaults to the current user's game data folder. Supply `--root` with the game **data** folder containing `.cache` when it lives elsewhere.

```sh
node tools/inventory/cli.mjs
node tools/inventory/cli.mjs --query "rail depot" --assets --json
node --test tools/inventory/inventory.test.mjs
```

The first command prints counts and warnings. The second prints **private** matching package and building records. Use a narrow search and keep any exports in ignored local storage. The query matches package name, tag or package ID. An individual building hidden in a differently named pack requires a pack query or an explicitly requested full scan.

```js
import { scanInventory, readThumbnail } from './tools/inventory/index.mjs'

const result = await scanInventory({ query: 'rail depot', includeAssets: true, prefabs })
const cover = await readThumbnail({ id: selectedPackage.id })
```

Pass an optional array of `{type, name}` from the current save snapshot's prefab sidecar as `prefabs`. Pass an optional trusted `gameRoot` directly to these functions. Keep the root under local configuration control. Neither a browser query nor an MCP argument should choose files to read.

## What the flags mean

| Evidence | Interpretation |
| --- | --- |
| Package listed | A member of the selected playset or a package directory on disk. Browsing history alone is excluded. |
| `installed` | A resolved version directory contains at least one recognized nonempty payload. No signature, completeness or loadability check. |
| `enabled` | A boolean declared by the selected on-disk playset, or null when unknown or outside it. |
| `status` | Enabled requires activation and a matching payload. Disabled and inactive distinguish an explicit switch from absence in the playset. Missing can mean a missing pin or unrecognized payload. Unresolved indicates multiple unpinned versions. Unknown covers unsupported activation data. |
| `readyForReview` | An enabled package with no issues detected in the requested scan. Direct mod dependencies must themselves have enabled status. DLC requirements block readiness. This check does not resolve transitive dependencies, constraints, loader order or conflicts. A metadata-only scan does not inspect buildings. |
| `assets` | Recognized BuildingPrefab records from enabled package archives. A region pack can contain hundreds including growables, variants and buildings that need unlocks. A single download can also contain multiple buildings. |
| `lotCells` | Declared width and depth when both fields are detected. Rotation, required network connections, sub-buildings, clearance and usable footprint need separate checks. |
| `referencedBySave` | Exact BuildingPrefab name match against the supplied registry, false for no match and null without a registry. Name collisions are possible. This does not count instances or establish origin. |
| `placementVerified` | Always false. Neither the current loaded asset set nor placement rules are observable through this probe. |

## Reader scope and limits

The observed cache under `.cache/Mods` contains version 1 `playset_config.json` and `pdx_mods_cache.json` plus `pdx_mods/<id>_<version>` directories. The reader matches source, ID and version. Unpinned duplicate directories stay unresolved. A cached name from another version may label an unresolved record, but tags and dependencies require matching metadata. Missing, off-disk and unsupported playsets cannot enable a package. A changed format should be checked against anonymized fixtures before raising the supported version.

Only local Paradox Mods packages are in scope. Base-game assets, owned DLC, manually installed content elsewhere and dynamically created prefabs need separate evidence. Package folders are scanned to four levels under a 5,000-entry budget. Deep scan reads up to 256 archives per package. The ZIP reader limits directory size to 16 MiB and 18,000 entries and samples up to 32 MiB of prefab data and names per archive. Stored records larger than 4 KiB use the first and last 2 KiB, so full integrity is unverified. Deflated members are limited to 2 MiB and checked for size and CRC. Save and map archives are skipped. Both tagged binary and text headers are recognized heuristically. Unsupported headers can be missed silently. `assetScan: partial` flags detected archive failures and limits. The local asset ID derives from package, relative archive and member name. Renames may change it, and updates at the same path may retain it.

## Visual evidence and a future runtime bridge

1. Preview only an explicitly selected package. `readThumbnail` reads a fixed local thumbnail, checks JPEG or PNG structure by content, removes application metadata and returns `{bytes, mimeType}` or null. It limits files to 4 MiB, 4,096 pixels per side and 8,388,608 total pixels. Final image decoding belongs in a browser. Serve privately with cache disabled and MIME sniffing disabled. A thumbnail filename is only a hint.
2. Treat a cover as evidence about the **package**. Obtain the player's opt-in for any specific image sent to a model. Keep a separate review record identifying image scope, package version, evidence hash, model and prompt version, visible features, uncertain guesses and user corrections. Never copy a pack's cover description onto every building. Avoid uploading bundled images, inventories or paths by default.
3. Shortlist buildings by footprint, frontage, era, intended use and constraints. Present uncertainty together with the recommendation. Store a proposed site as a reviewable drawing. Changing the playset, package version or save should trigger a new evidence check.
4. Prototype an optional read-only in-game exporter against the installed game build. Verify actual loaded prefab identities, content availability, unlocks, lot dimensions and network requirements separately. Test placement-tool validation at a specific position and rotation before making any site-level claim. If no supported validation is available, leave the placement flag false. Preserve the existing file reader as a fallback.
