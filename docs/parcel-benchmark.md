# Street and parcel comparisons

The benchmark imports real street geometry into small, isolated planner cities. It passes only streets and a selection to frontage detection, then runs the normal block planner with synthetic lot sizes. Mapped buildings are withheld from generation. It never opens a player save, contacts a game or modifies an active plan.

## Repeat a comparison

Use a separate cache directory outside version control. The optional first download queries the public Overpass service sequentially and reuses existing files. Keep the cache unchanged between runs. Never commit downloads, derived maps or player data.

```powershell
node scripts/benchmark-parcels.mjs tmp/street-study --download --maps
Copy-Item tmp/street-study/metrics.json tmp/street-study/before.json
# Make the planner change, then run offline
node scripts/benchmark-parcels.mjs tmp/street-study --maps
node scripts/parcel-report.mjs tmp/street-study/before.json tmp/street-study/metrics.json tmp/street-study/atlas.html
```

Open the local HTML. Filter to reduced overlap to inspect regressions. The dark line on a lot is its front. The reference panel shows footprints, without inferred door locations.

## What the scores mean

- Fill counts occupied 8 m intervals along a street. A footprint or lot must cover at least 2 m of the interval, or half a shorter tail. Compare the mean absolute error as well as average fill. Empty and overfilled blocks can cancel out.
- Alignment compares the distribution of those intervals by street, summing the smaller share on each street. A match on the address street within 55 m takes priority, followed by the nearest street. On courts the score compares sides of the approach. This cannot verify a front door.
- Overlap is the intersection divided by the union of occupied intervals. Every site gets equal weight in all averages.
- Closed street faces must lie within the sample and contain at least three qualifying footprints. The importer skips freeways, alleys, bridges and tunnels. It keeps closed building ways of at least 35 square metres, excluding common outbuildings. Missing data, unmodeled multipolygons, parks and parking all affect comparisons.
- A court needs a mapped turning circle. The test uses a local window around the last stretch, excluding explicitly addressed neighboring buildings and simulated lots on other streets. It measures the approach, with no assumed turning radius or test of radial lots around the bulb.

## First comparison

The reference planner was 967a679. The 109 sites included 2,404 mapped footprints across row-house neighborhoods, flats, detached houses, central commercial blocks and suburban courts. The final 24 sites in Baltimore, Detroit and Buffalo were added after choosing the rules. Buffalo contributed only one qualifying site.

| Mean per site | Reference | Revised |
| --- | ---: | ---: |
| Occupied frontage (mapped 48.1%) | 42.4% | 46.7% |
| Absolute fill error | 13.43 pp | 13.28 pp |
| Street alignment | 59.6% | 63.2% |
| Interval overlap | 41.3% | 42.8% |

Street alignment on the last 24 sites went from 56.3% to 60.9%. Their interval overlap went from 36.2% to 36.1%. Inspect Pittsburgh for overfilled edges, Waukesha for excess coverage on short streets and Philadelphia for blocks too shallow for two 16 m rows. Do not relax clearance or invent zoning to match a roof outline.

The simulation uses assumed 12 m roads in row-house districts and 16 m elsewhere. Building type is selected by sample. There is no local asset catalog, terrain, actual game grid or mesh deformation in these comparisons. Separate tests cover primary cells, obstacles, player overrides, pinned buildings and shuffle behavior.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under ODbL. Queries use the [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_API_by_Example).
