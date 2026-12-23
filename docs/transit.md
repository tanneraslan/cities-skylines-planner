# Transit and service layers

Use **Transit** in the left sidebar. The demo has a bus network, a tram, a local train and six service sites. Real cities only display observed data and plans that the player or an agent adds.

## Reading the map

| Mark | Interpretation |
| --- | --- |
| Purple track marks along a road | The save reports tram infrastructure. This does not imply passenger service. Enable Streets and Tram tracks. |
| Numbered colored line | A transit plan, example, imported line or observed service. The list identifies the source. Exact shared plan segments use parallel strokes. |
| Solid saved lane path | An ordered chain of checked lane curves from the save. Stop markers retain their boarding locations, which can be well away from a ship lane. |
| Dashed saved line | Consecutive game waypoints. The intervening vehicle path is unknown. A dashed draft is also labeled as a draft in the list. |
| Small outlined circle | A visible stop. Individual stops fade out at the smallest scale. |
| Large ring with dark center | Nearby stops from multiple routes. The cluster is created in screen space. Zoom in to separate stops and inspect access. |
| 400 m circle | Straight-line distance around a displayed stop cluster. This ignores rivers, grades, station entrances, fenced rail corridors and walking routes. |
| Service emblem | A saved or proposed facility. Activation, capacity and service area are separate questions. |
| Light parcel | An estimated oriented lot rectangle based on a saved building transform and lot dimensions. It does not trace a mesh. |

Click a route to isolate it and step through its stops. Isolation hides unrelated service markers and keeps the selected stops visible even at a small scale. Use **Show all** to return to the full view. [Lane decoding notes](../research/routepaths.md) explain when a route falls back to waypoints. MCP clients can read ordered curves in pages with `transit_lines` by supplying `id` and `geometry:true`. Use the same ID without geometry for ordered stops. Toggle individual modes, cargo, markers and stop circles independently. Same-route bends that lack a stop reference preserve the path without inventing a station. Traffic, frequency and ridership are not estimated from route geometry. Scores in the optional road coverage arrays remain uncalibrated. See [observed fields and data limits](../research/save-coverage.md).

## Plan a new line

Select the bus tool. Click points in travel order, including corners that should stay on the alignment. Press Enter or Finish. Choose the mode, short code, color and whether it carries cargo. Clear the stop name for each bend. Keep at least two named stops. Save the draft and select **Edit** to drag points. Plans are conceptual and do not automatically follow vehicle lanes.

A planning agent can call `transit_lines` to list services or page stops for a selected ID. `city_places` reads a bounded list of saved buildings, stops and outside connections. `propose_feature` accepts a transit proposal with this shape after filling in the current snapshot and revision.

```json
{
  "name": "West Pier shuttle",
  "kind": "transit",
  "points": [[-1350,-790],[-550,-790],[-550,-330],[450,-330]],
  "transport": {
    "type": "bus", "code": "8", "color": "#125f99", "cargo": false,
    "stops": [{"index":0,"name":"West Pier"},{"index":2,"name":"Market"},{"index":3,"name":"City Hall"}]
  },
  "reason": "Connect the pier and civic center with a transfer at Market."
}
```

## Why these layers are separate

The [CSL Map View workshop page](https://steamcommunity.com/sharedfiles/filedetails/?id=845665815) describes a game exporter paired with a standalone viewer. [CS2MapView](https://github.com/gansaku/CS2MapView) continues the approach. This planner can read a supported local save without a mod and optionally use a local CS2MapView export for higher fidelity transit curves.

We reviewed the upstream [mode and stop configuration](https://github.com/gansaku/CS2MapView/blob/ecba18732777acb3de18a8378f06ab5047bc0e23/CS2MapView.Core/Config/TransportRouteMapConfig.cs), [CS II line renderer](https://github.com/gansaku/CS2MapView/blob/ecba18732777acb3de18a8378f06ab5047bc0e23/CS2MapView.Core/Drawing/Transport/CS2/CS2TransportLineLayerBuilder.cs), [service symbol mapping](https://github.com/gansaku/CS2MapView/blob/ecba18732777acb3de18a8378f06ab5047bc0e23/CS2MapView.Core/Drawing/Labels/CS2/CS2MapSymbolDefs.cs) and [transport interchange types](https://github.com/gansaku/CS2MapView/blob/ecba18732777acb3de18a8378f06ab5047bc0e23/CS2MapView.Serialization/CS2TransportLineData.cs). Those interfaces informed the independent Canvas implementation. Planner artwork uses Lucide icons. No original viewer code, icons or game bundles are included.

## Compare a CS2MapView export

Open a matching `.cs2map` in the Transit tab. Its route layer temporarily replaces saved lane paths and waypoint guides. Saved terrain, roads, planned lines and service sites stay put. The reader uses the two XML entries in memory. It neither installs a game mod nor uploads the file. Imported stops list membership in file order, which may differ from travel order. The planner leaves gaps between disjoint cubic segments. Restore save lines or reload to remove the comparison. MCP continues to report the local save and plan. The browser comparison is ephemeral.

An earlier custom map archive may share the extension without containing compatible XML. Matching a city name does not verify a save date. Check a known station and nearby tracks before trusting it. Synthetic browser tests cover supported structures. A live exporter run against the current game build remains to be verified.
