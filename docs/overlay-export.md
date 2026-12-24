# Manual PNG reference overlay

Export the accepted plan as a **4096 × 4096 transparent PNG**. The browser downloads `city-plan-overlay.png`. This action writes no game files and does not connect to a running game. **In-game orientation and calibration have not been verified.** Compatibility with any particular Image Overlay mod or version still needs testing.

For a subset of the plan, open [Guide](clients.md), enable the desired layers and choose **Export PNG**. Turn off **Include labels** to suppress names. The editor's **Overlay** button still includes every accepted layer.

## Prepare an image

1. Open the city and confirm the current save. Review and accept the features you want in the reference.
2. Use the planner's overlay export. The export includes every accepted feature in the supplied plan, independently of pan, zoom and on-screen opacity. Drafts, review proposals, declined items and archived source drawings are omitted. An empty selection returns an error.
3. Check the PNG on a contrasting background. Outside the plan markings, pixels are transparent. The file contains no terrain, water, existing network, selection handles, toolbars or diagnostics. Pin and region names are visible, so review them before sharing.
4. If your chosen overlay tool supports PNGs, load the file manually according to that tool's instructions. Repeat the export and reload after plan changes.

## Align the image

The top edge is planner north. The image covers the **full snapshot bounds** with no crop or padding. The buildable tile boundary may cover a different extent. Keep the transparent margins. Automatic trimming will move the plan.

| PNG edge | Game coordinate |
| --- | --- |
| Left | Minimum X |
| Right | Maximum X |
| Top | Maximum Z |
| Bottom | Minimum Z |

Plan coordinates are `[east, south] = [game X, −game Z]`. The exact projection to continuous pixel edges is

```text
u = 4096 × (east − minX) / (maxX − minX)
v = 4096 × (south + maxZ) / (maxZ − minZ)
```

Use the midpoint of the snapshot bounds for the image center. Image width in metres is `maxX − minX` and height is `maxZ − minZ`. On a rectangular snapshot each axis fills the square independently. A tool with only uniform scaling may be unable to reproduce both dimensions.

For a first calibration, use three recognizable, widely separated points away from a single straight line. A bridge approach, a rail junction and a road intersection work well. Use existing accepted landmarks or add temporary accepted pins and remove them after checking.

- Align one point, then check the other two at opposite ends of the city. A uniform displacement suggests an origin offset. Increasing error with distance suggests a scale or rotation mismatch.
- Check whether north and south or east and west are swapped before adjusting rotation. If the receiving tool uses a different axis convention, correct it there if supported.
- Reduce opacity in the receiving tool so the original game surface stays visible. Verify alignment again after changing maps, bounds or overlay settings.

## Read the markings

Blue indicates roads. Rust with pale center ticks indicates rail. Magenta dotted lines are sketches. Dark outer casings identify bridges. Long gaps identify tunnels. Green shading shows regions and purple dots mark pins. The renderer abbreviates long names and skips labels that would overlap. Line widths are illustrative and do not define a right-of-way or engineering clearance.

This image is a flat reference. It carries no elevations, snap targets, construction instructions or editable control points. Keep the editable plan for revisions.
