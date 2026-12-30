# Find a building without knowing its package

Search for a building name such as **roundhouse**, an observed characteristic such as **brick warehouse**, or a lot size. Each result includes its package, installed version and asset ID. Use that package ID and building name to inspect the record or [test it against a drawn site](sites.md). Keep the asset ID to distinguish similarly named entries.

The search runs locally on a loaded city snapshot. It reads enabled package headers, locally installed vanilla prefabs, the current save's prefab and place sidecars, and optional local review text. It fetches no remote catalog data. First use scans across packages. Subsequent calls reuse unchanged header data in memory.

## Building groups

Open **Assets → Buildings → Ploppable groups & filters**. Choose a specific zone within a pack or the entire pack. For example, select North American low-density residential from Vanilla alongside a creator's historic storefronts. Filter placement to **Automatic rows** to exclude services and other manual candidates. **Prefab details** keeps the exact internal name for game searches.

Use **Add tags** on a building to save local preferences for that package version. A tag of `manual only` keeps an asset out of automatic rows. Use `infill` to opt in an unclassified custom building. Services stay manual. Tag edits do not modify the city or the game.

Call `building_facets` over MCP or `GET /api/building-facets` through the companion to discover groups for this playset. In `search_buildings` supply the returned group IDs in `filters.groups` and pack IDs in `filters.collections`. A match may come from either list. Required tags apply to every match. Groups identify the pack and its source zone, falling back to inferred use and density when a zone reference is missing.

The readable heading lives in `facets.displayName`. Model lookups retain the original `name` and exact asset ID. Explicit zone and access fields take priority over name clues. A single-home zone provides a low-density estimate. Building level and lot dimensions alone never determine density. In particular, mixed-use prefab names can retain their original residential template.

## Vanilla catalog

On Windows, automatic detection checks the default Steam location and common SteamLibrary folders on drives C through H. Set `PLANNER_CS2_GAME` to the installation folder containing `Cities2_Data` to use another location. Restart the planner after changing it. The reader supports little-endian Unity version 22 serialized files without type trees. Unsupported layouts can leave the Vanilla group unavailable.

The local reader follows spawnable building, zone and model references. It skips unconfirmed content prerequisites, ambiguous records and missing mesh links. This catalog confirms available local data only. It cannot confirm runtime unlocks or in-game placement.

## Query options

```js
import { searchBuildings } from './src/building-search.mjs'

const result = await searchBuildings({
  query: 'depot', width: 12, depth: 8, fit: 'within',
  rotate: true, evidence: 'any', limit: 20
})
```

In strict mode supply a term, lot dimension, evidence restriction or building filter. Filters apply together.

| Option | Meaning |
| --- | --- |
| `query` | Up to 100 characters. Search ignores capitalization, accents and separators. Strict mode requires at least three letters or digits in a nonempty query. |
| `match` | Default `strict` requires every word in names, individual reviews or personal and creator tags. The browser uses `best`, which also checks labels and pack names, then shows partial matches if needed. `prefer` keeps alternatives. |
| `filters` | In addition to groups and collections, specify `infill` (boolean), `use` (residential, mixed, commercial, office, industrial or unknown), `density`, `position`, `standalone` or required `tags`. Only automatic row candidates count toward a group. Whole packs can include manual buildings. |
| `width`, `depth` | Optional positive integer lot dimensions in cells, each at most 1,023. A dimension filter excludes unknown sizes. |
| `fit` | `exact` by default. Use `within` for a maximum size on each supplied axis. |
| `rotate` | Defaults to true. If only a quarter turn satisfies the filters, the result has `rotated: true`. Declared dimensions always retain their original order. |
| `evidence` | `any`, `reviewed`, `referenced`, `group-supported` or `placed`. |
| `offset`, `limit` | Zero-based offset, page size 1–40, default 20. Repeat the same filters with `nextOffset` until it is null. Restart after a save, playset or review change. |

The response includes `snapshot`, `total`, `offset`, `limit`, `nextOffset`, `warnings` and `matches`. Exact normalized names rank first, followed by name substrings, mixed matches and review-only hits. Within a rank, unambiguous names precede collisions. The final tie-breakers are building name, package ID and asset ID.

## Interpret the evidence

- **Reviewed** means an individual asset review matched the exact package ID, version and asset ID. Searchable fields include visible details, possible uses, style, era, access and player corrections. `matchedFields` and a short excerpt identify text matches. This is literal text search. Check context, especially for negative corrections or speculative uses. Cover descriptions stay at package level.
- **Referenced** means an exact type and name occurred in the save registry. **Group-supported** adds corroboration from other prefab names. **Placed** requires a matching observed building count above zero with no known identity conflict. These filters describe the loaded snapshot. [Save evidence and its limits](inventory-evidence.md)
- Identical names remain separate records. `nameCollision` includes exact duplicates in other scanned enabled packages, even ones excluded by dependency checks. Compare package and asset IDs before recommending one.
- Only resolved, installed and enabled packages with clear scan and dependency evidence qualify. The search follows declared mod dependencies through the available graph. Missing nodes, cycles, unconfirmed DLC and partial package scans exclude affected packages. Version constraints, load order, runtime conflicts and unlocks remain unverified. A backup, update or incomplete cache can change the result.
- Warnings may describe the wider scan. A missing candidate can indicate unavailable evidence. Check its package separately if known. DLC-only records outside the enabled package index remain excluded. Every result carries `placementVerified: false`.

Run `node --test test/building-search.test.mjs test/building-groups.test.mjs` for synthetic cases covering collisions, review scope, size filters, paging, dependency chains, save evidence, group selection and vanilla identity checks.
