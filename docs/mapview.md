# Comparing a CS2MapView archive

## Networks

Open **Layers → Compare .cs2map** for a road and rail comparison. **Next difference** frames each unmatched segment. Blue indicates current save geometry. Pink dashes indicate file geometry. A split segment, an exporter omission and a rebuilt road can all produce unmatched curves. The comparison cannot establish demolition. **Clear comparison** restores the ordinary view. Loading a new snapshot also clears the comparison.

The browser compares all four horizontal curve controls within 3 cm, accepts either direction and counts each match once. Elevation, node connectivity, type within a network, width, service and ownership are outside this comparison. Overlapping decks may look identical. Roads and rails are read from `roads.xml` and `rails.xml`, bounded at 32 MiB and 24 MiB respectively, with a maximum of 60,000 segments per type. A comparison does not need transit data.

Use an archive with the same city name. One earlier local export uses “Cheboygan” for “Cheboygan, MI”. The network comparison permits this alias only if world bounds match within a metre, at least 10 curves match and at least half the smaller network matches. Transit still requires the active city name. An older archive derived from the same save reader is a regression fixture. Independent verification needs an actual game export.

References include the upstream [road serialization](https://github.com/gansaku/CS2MapView/blob/ecba18732777acb3de18a8378f06ab5047bc0e23/CS2MapView.Serialization/CS2RoadsData.cs), [rail serialization](https://github.com/gansaku/CS2MapView/blob/ecba18732777acb3de18a8378f06ab5047bc0e23/CS2MapView.Serialization/CS2RailsData.cs) and [map-space geometry](https://github.com/gansaku/CS2MapView/blob/ecba18732777acb3de18a8378f06ab5047bc0e23/CS2MapView.Serialization/CS2Geometry.cs).

## Transit

Open **Transit → Open .cs2map** and select an export from the city currently loaded in the planner. The browser replaces the observed route guides for this view. Your sketches and proposed lines remain separate. Use **Restore save lines** to return to the saved guides.

The browser reads the selected file locally. The importer does not upload the archive, unpack it to disk, modify the game save or install a mod. It uses an existing `.cs2map` export. Creating a new export requires a compatible exporter separately.

## What the export tells you

- Route paths retain the exported cubic Bézier controls and segment order. Gaps stay open. The displayed length is a sampled estimate along the curves and excludes those gaps.
- Stops use the positions and names from the export. Each stop links to lines by entity ID. A stop can serve multiple lines. Numbers are display labels, so two lines with the same number stay distinct.
- **Stop membership is available. Travel order is unknown.** Stops appear in export order. The archive does not provide a sequence of visits, arrival times or passenger counts.
- The importer compares the city name after trimming and Unicode normalization. A mismatch fails. If world bounds differ by over one metre the reader warns and preserves the original coordinates. A name match cannot identify a particular save revision. Check a familiar station or bridge before using an older export as a reference.

## Data contract

[reader.mjs](../tools/mapview/reader.mjs) exports `readMapView(file, city)`. It accepts a browser `File` or `Blob`, plus `city.cityName` and optional `city.bounds` in game coordinates. The promise resolves to `{lines, warnings}`. Warnings are strings. Invalid archives throw an error before any routes are installed.

```js
const { lines, warnings } = await readMapView(file, city)
const first = lines[0]
const controls = first?.curves[0]
const stops = first?.transport.stops
```

| Field | Meaning |
| --- | --- |
| `id`, `kind`, `name` | `export-` followed by the exported line entity ID, `transit`, and the decoded name |
| `curves` | Ordered cubic controls as four `[east, south]` points in metres per curve |
| `points` | Sampled horizontal points for map bounds and labels. Use `curves` for drawing to preserve breaks. |
| `curveLength` | Estimated length in metres, summed independently over each curve |
| `transport` | `{type, code, color, cargo, stops}` with a string line number, six-digit hex color and boolean cargo flag |
| `transport.stops` | `{point, name}` entries in file order. Positions are independent of sampled curve indices. |

## Format notes

The implementation was checked against the local [CS2MapView](https://github.com/gansaku/CS2MapView) source checkout. The relevant interfaces are `CS2MapView.Serialization/CS2MainData.cs` and `CS2MapView.Serialization/CS2TransportLineData.cs`, plus the exporter's `GeometryUtil.cs`, `TransportLinesReader.cs` and `ZipDataWriter.cs`. The adapter uses browser APIs and an independent JavaScript implementation.

The two data entries are `main.xml` and `transports.xml`. `CS2MainData/CityName` identifies the city. `CS2TransportLineData/Lines/Line/Segments/Segment/Curves/Curve` contains the four map-space coordinate pairs `x0,y0` through `x3,y3`. Those Y coordinates already increase southward. Each `Stops/Stop/Position` is a raw game vector. Convert only the stop coordinates to `[X, -Z]`. Each `Stop/Lines/Line` refers to a line's `entity` attribute.

The currently recognized type values are 0 for bus, 1 for train, 3 for tram, 4 for ship, 7 for air, 8 for metro and 10 for ferry. Other numeric types appear as Other. Cargo is independent of mode. Lines without curves are omitted with a warning. References to missing lines are ignored and reported. Duplicate references to one line from the same stop are collapsed.

## Limits and verification

The importer handles single-disk ZIP archives with root-level entries, stored or compressed using raw DEFLATE. It requires a browser supporting `DOMParser` and, for compressed entries, `DecompressionStream('deflate-raw')`. ZIP64, encrypted entries, duplicate names and path components are unsupported. Only the two required records are decompressed. Their headers, byte counts, bounds, optional descriptors and CRC-32 values are checked.

| Resource | Maximum |
| --- | ---: |
| Archive | 1 GiB |
| Central directory | 128 records and 256 KiB |
| Uncompressed `main.xml` | 1 MiB |
| Uncompressed `transports.xml` | 24 MiB |
| Lines and curves | 2,000 lines and 80,000 curves |
| Stops and line associations | 25,000 stops and 100,000 associations |

The reader accepts UTF-8 XML with an optional XML declaration. Document type declarations, processing instructions, comments and CDATA are outside the supported export format. Numeric controls must be finite and within ±65,536 m. Out-of-map services can therefore retain their external approaches.

Run `node --test tools/mapview/reader.test.mjs`. The tests generate synthetic archives and import them in an isolated Playwright browser page with requests blocked. The runner checks `PLANNER_BROWSER`, an installed Windows Edge executable, then Playwright Chromium. It reports a skip if no browser is available. Synthetic fixtures verify parsing and error handling. Compatibility with a current in-game export remains to be verified with a player-provided file.
