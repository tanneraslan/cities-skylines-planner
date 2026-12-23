# Package evidence from a save

Use a single snapshot's prefab registry and mapped places together. The enhanced scan looks for corroborating prefab names grouped together in the save, and independently checks for mapped building instances. **Neither signal verifies current placement, ownership or compatibility.**

```js
import { scanInventory } from './tools/inventory/index.mjs'

const result = await scanInventory({
  query: 'rail depot', includeAssets: true, originEvidence: true,
  prefabs, places
})
```

Use arrays from the same manifest's `prefabs` and `places` sidecars. An absent places sidecar means unknown, while an empty array means the snapshot contained no mapped locations. Never join records across saves using a group number.

## How to read a result

The original `referencedBySave` flag is a name lookup. Each building in the enhanced scan additionally carries `saveEvidence`.

| Status | Interpretation |
| --- | --- |
| `group-supported` | The exact building type and name matched once on each side. At least one other distinct name independently matched the same package and snapshot origin group. |
| `name-only` | One exact type and name match, without independent group support. This is also the fallback on older snapshots. |
| `ambiguous` | The same type and name appeared more than once in the registry or scanned headers. |
| `conflicting` | Group assignments, mapped origins or observed lot sizes disagree. Check the package version and save. |
| `not-referenced` | This type and name were absent from the supplied registry. The player may still have the package enabled. |
| `unavailable` | The registry was unavailable. |

- `supportingNames` excludes the queried building's own name. Examples of independent evidence include a package-specific track or lane prefab. The reader recognizes exact text or binary root type and name pairs. It does not use substrings or case folding for joins.
- `placedCount` counts mapped building records with the matching prefab type and name and a consistent snapshot group when known. It excludes transport stops and outside connections. Null means evidence was missing, ambiguous or inconsistent. Zero means no such mapped building was observed. This count refers to the save's prefab, and can include attached structures. It cannot prove the current package supplied that building.
- `lotMatch` compares known saved [width, depth] cells in that order against the declared package dimensions. It is `same`, `different` or `unknown`. Conflicting dimensions remain visible even when the matching saved name has a positive count.

## Provenance and limits

The save reader replaces each repeated nonzero 16-byte registry token with a snapshot-local positive integer, and uses null for zero tokens. In a local validation, uniquely matching building names consistently grouped by package. The same token could occur on several different prefab types. Its exact game semantics remain undocumented. Treat it as a grouping hint. It is unsuitable as a stable package ID, content checksum or version identifier. The inventory never needs the original bytes.

The enhanced scan examines recognized headers in **all resolved enabled packages**, then returns only queried matches. This lets a second package contradict an otherwise convincing match even outside the query. Repeated identities cannot support a group. Finding different packages in one group, or one package across different groups, blocks attribution. Disabled, missing, unresolved, base-game and unsupported content can still hide competing identities. See [the local inventory reader](../research/skyve.md) for scope.

The join caps each sidecar at 500,000 rows. The reader stops starting archives after 2,048 attempts or 250,000 recognized headers, subject to the existing per-archive limits. `origin-census-partial` and `origin-census-budget-reached` indicate reduced coverage. The process caches parsed headers only, with limits of 1,024 archives and 100,000 identities. File stamps include file identity, size, modification time and change time. Each scan rebuilds activation and save evidence. Restarting the reader clears cached data.

Run `node --test tools/inventory/inventory.test.mjs test/inventory-evidence.test.mjs`. Synthetic fixtures cover duplicate identities outside the query, stale archive replacement, missing sidecars, old snapshots, inconsistent groups, mapped counts and lot conflicts.
