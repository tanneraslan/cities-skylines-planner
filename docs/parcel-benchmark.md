# Compare the land division

Run the real frontage and lot planners on isolated street networks. Withhold local tax and deed polygons until scoring. Neither block selection nor measurement uses roofs, building counts or occupancy. The generated boundary is the full plot including yard space. This benchmark never opens a player save or contacts the game.

## Run locally

Use an untracked cache outside the source files. Download once and keep both inputs fixed when comparing changes. These commands use PowerShell.

```powershell
node scripts/benchmark-parcels.mjs tmp/street-study --download --maps
node scripts/parcel-report.mjs tmp/street-study/land.json tmp/street-study/atlas.html
# Subsequent runs are offline
node scripts/benchmark-parcels.mjs tmp/street-study --maps
```

Save a copy of land.json before re-running if you want to compare revisions. Raw extracts and generated maps stay local. The benchmark requests geometry, street labels and record fields only. It does not request owner names or mailing information.

## Read the atlas

- Coverage is the fraction of mapped parcel land covered by the planned lots. Outside measures the fraction of planned land beyond mapped parcels. The CLI also shows the intersection over union of the two combined land areas.
- Lot fit scores the individual divisions. Each recorded parcel and each generated lot takes its best match by intersection over union. Average the scores weighted by area across both sets. Splitting a property into equal halves or merging two equally sized neighbors gives full coverage but only 50% lot fit.
- Sort by splits or merges to find blocks with misplaced divisions. The recorded land panel highlights a parcel containing at least two planned lots. The planner panel highlights a lot combining at least two recorded parcels. Each contained shape must have at least two thirds of its sampled area and at least 8 m² inside the larger shape. This heuristic ignores minor offsets and can miss partial overlaps. Counts describe the clipped sample and imply no change in legal ownership.
- Street match compares recorded and generated street names on shared land. On closed blocks, the recorded street must be identifiable on the block. On court windows, include neighboring streets as well. No inferred nearest-street substitute is used for missing labels. This cannot verify actual entrances.
- The atlas shows the largest differences between coverage and lot fit first. The optional 8 m trial uses only one-cell frontages in sample collections that have them. It divides longer runs into batches of up to 12 addresses. It changes both the width selection and batching, so the comparison cannot isolate their separate effects.

## Scope

Use the full street-bounded polygon or a fixed window around a mapped turning circle. A half-metre sampling grid clips land to that window, includes holes and keeps multipart parcels together. Repeated condo outlines count once. Residual overlaps go to the first record covering a cell. Counts describe parcel pieces within each study area. Court windows can clip properties and include neighboring streets. Every qualifying site with mapped land counts, even if it generates no lots.

The production planner uses synthetic sample portfolios and estimated street widths of 12 m in row districts and 16 m elsewhere here. No player inventory, actual simulation grid, terrain or deformation is included. The parcel layers come from different years. A tax or registry parcel may be vacant or public and is not necessarily a buildable site, legal survey or distinct owner.

## Initial results

Comparing planner 967a679 with 2714718 on the same 108 sites yielded 2,084 mapped parcel pieces. Each site has equal weight for coverage and lot fit.

| Metric | 967a679 | 2714718 |
| --- | ---: | ---: |
| Coverage | 68.8% | 71.7% |
| Land intersection over union | 62.1% | 64.6% |
| Individual lot fit | 28.3% | 29.4% |

On the nine Chicago blocks, the standard run covered 91.8% of the land with 223 lots against 405 recorded parcels. The 8 m trial also covered 91.8% and produced 405 lots, with lot fit rising from 32.4% to 38.3%. Counts still differed on individual blocks. The same trial moved Philadelphia from 23.2% to 24.5% fit and Boston from 28.5% to 30.1%. Investigate local width distributions, rear lot lines, corner ownership and radial courts before changing production defaults.

## Public data

Street data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under ODbL via the [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_API_by_Example).

- [Philadelphia Department of Records](https://catalog.data.gov/dataset/department-of-records-property-parcels) uses deed boundaries. The study selects status 1 and excludes positive inactivation dates.
- [Cook County 2024](https://gis.cookcountyil.gov/traditional/rest/services/parcelHistorical/MapServer/2024) uses base parcels.
- [Boston](https://gisportal.boston.gov/arcgis/rest/services/Parcels/Parcels_current/MapServer/0) uses FEE polygons, excluding roads and water.
- [Milwaukee County](https://lio.milwaukeecountywi.gov/arcgis/rest/services/PropertyInfo/Parcels_EagleView/MapServer/0) covers the western residential sample. [City of Milwaukee](https://milwaukeemaps.milwaukee.gov/arcgis/rest/services/property/parcels_mprop/MapServer/1) covers the Third Ward.
- [Waukesha County](https://gis.waukeshacounty.gov/host/rest/services/Web_Tax_Parcel/MapServer/2) supplies the court sample.
- [Detroit](https://services2.arcgis.com/qvkbeam7Wirps6zC/arcgis/rest/services/Parcels_Current/FeatureServer/0) supplies the central city sample.
