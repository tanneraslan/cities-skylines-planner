# Find a building without knowing its package

Search for a building name such as **roundhouse**, an observed characteristic such as **brick warehouse**, or a lot size. Each result includes its package, installed version and asset ID. Use that package ID and building name to inspect the record or [test it against a drawn site](sites.md). Keep the asset ID to distinguish similarly named entries.

The search runs locally on a loaded city snapshot. It reads enabled package headers, the current save's prefab and place sidecars, and optional local review text. It fetches no images or remote catalog data. First use scans across packages. Subsequent calls reuse unchanged header data in memory.

## Query options

```js
import { searchBuildings } from './src/building-search.mjs'

const result = await searchBuildings({
  query: 'depot', width: 12, depth: 8, fit: 'within',
  rotate: true, evidence: 'any', limit: 20
})
```

Supply a search term, at least one lot dimension or an evidence filter. Filters apply together.

| Option | Meaning |
| --- | --- |
| `query` | Up to 100 characters with at least three letters or digits when present. All words must match. Search ignores capitalization, accents and separators. A term can occur inside a longer word. |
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
- Warnings may describe the wider scan. A missing candidate can indicate unavailable evidence. Check its package separately if known. The reverse search excludes base-game and DLC-only records outside the enabled package index. Every result carries `placementVerified: false`.

Run `node --test test/building-search.test.mjs` for synthetic cases covering collisions, review scope, size filters, paging, dependency chains and save evidence.
