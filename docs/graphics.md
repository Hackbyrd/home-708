# Graphics implementation

The production app is Vue in `apps/web`. Its Three.js controller lives in
`packages/scene/src/controller.ts`; it imports the procedural model from the root
`src` and `data` directories. `legacy/v1-static` is the frozen original.

The reference reconstruction is documented in [reference-reconstruction.md](reference-reconstruction.md). It corrects geometry and the default furniture arrangement while preserving the mirrored coordinate system and editor support.

- `src/architecture.js` builds the photographed mansard, dormers, pediments and cast-stone lintels.
- `src/surfaces.js` builds seeded color and separate linear-space bump textures
  for brick, slate, fieldstone, wood, woven cloth, leather and tile. Geometry UVs
  are in feet; repeat density belongs to the material, including when the editor
  changes finishes. Shared samples avoid per-object texture allocations.
- `src/furniture.js` adds eased casework edges, cushion welting, pillows, framed
  cabinet doors, drawer fronts, handles, burners, appliance controls, open ceramic
  tub/basin shells and branching indoor plants. Factories retain existing kinds.
- `src/botanical.js` generates folded leaf geometry and seeded instanced crowns.
  Outdoor trees have trunks, limbs and twigs. Foliage uses the existing seasonal
  materials and visibility lists, including bare winter branches. Snow cover
  follows floor peels so hidden roofs do not leave floating white surfaces.
- `packages/scene/src/pbr.ts` supplies local image-based lighting and creates the
  post-processing chain in `packages/scene/src/post/` (see "Frame pipeline").
- `packages/scene/src/merge.ts` folds the authored house into far fewer draw
  calls once it is built. Static meshes that share a material are merged per
  level, ceiling, roof, site, stair flight and wall group, and each furniture
  piece is merged per material as its factory creates it. Geometry with the
  usual position/normal/uv layout shares a bucket however it was authored, and
  coplanar glass panes of one wall are joined in clusters up to 9 ft wide.
  Floor picks, garage doors, chimney smoke, the modular sofa, mirrored pieces
  and instanced foliage stay separate. Merged wall and pane meshes record every
  original segment's offset and size so per-side wall paint still coats each
  segment, and merged furniture meshes carry the number of parts they replaced
  so the editor's finish slots are chosen as before. The landscape's static
  meshes (fence rails, piers, beds, tree trunks and limbs) are merged per
  material in `legacy.ts`; instanced pickets, planting and tree crowns are not
  touched. The debug API reports the house result through `getMergeReport()`,
  and `mergeGeometry: false` keeps every house mesh for geometry debugging.
- `packages/scene/src/snapshot.ts` draws each level that nobody is editing as a
  "snapshot": one baked mesh per material and shadow-flag set, built from the
  level's current furniture, walls, fittings and paint coats (`bake.ts`). The
  original meshes stay in the scene graph, hidden leaf by leaf, so ids, wall
  segments, room floors, lights and every editor raycast work exactly as
  before; snapshot meshes never raycast. Transparent, instanced and
  multi-material meshes, floor picks, ceilings, garage doors, smoke and
  single-mesh pieces (rugs) are never baked. Neither is any mesh with a
  bounding radius of 6 ft or more (walls, floor slabs, long trims;
  `occluderRadius`): those cover most of the pixels in a room view, and only
  as separate meshes are they drawn nearest first, so that the near wall
  rejects what is behind it. Baking them made the Smooth kitchen view 25%
  slower. The level being edited shows its
  originals. Every editor save marks the snapshots suspect; a level whose
  contents really changed goes back to its originals and is baked again after
  a quarter second of quiet, one level per frame, and a whole layout arriving
  at once (start-up, import, reset) is baked immediately. Every device allows
  24 MB of snapshot buffers (the default layout uses about 17.5 MB, so all
  four levels bake). If a layout ever outgrows the budget, snapshots of levels
  that are peeled away are given up first, and a level that still does not fit
  stays on its originals. A bucket with more than 6,000 vertices is split into
  up to six spatial chunks (a 2 x 3 grid over the level) so a camera standing
  in a room culls the rest of the level again; small buckets stay one mesh, so
  a room view still submits more triangles than the originals did, in fewer
  draw calls. A finer grid was measured and bought under 2% in the great room
  for 8% more draws in the aerial view.
  Once a snapshot is on the GPU its CPU arrays are released, and the hidden
  originals' GPU buffers are freed (their CPU arrays stay for the editor and
  raycasts, and they upload again when the level is edited).
  `staticSnapshots: false` turns the feature off, and `CH.snapshots` (`stats`,
  `setForcedOff`, `flush`, `invalidate`) inspects it or forces the originals
  back for comparison.

## Frame pipeline

The Graphics selector offers three presets. All share the same geometry and
materials.

| Preset | Shadows | Post-processing (desktop) |
| --- | --- | --- |
| Smooth (`low`) | none | direct render to the canvas, browser MSAA |
| Balanced | 2048 px sun map | HDR target, bloom, FXAA |
| Detailed (`high`) | 4096 px sun map | the same plus 16-tap depth ambient occlusion and a stronger bloom |

- **One scene render per frame.** Balanced and Detailed draw the scene once
  into a half-float target; one composite pass applies ambient occlusion,
  bloom, tone mapping and the sRGB transfer, and FXAA runs last, as it always
  has. There is no second scene pass. Targets are re-fitted lazily and only
  when the pixel size really changes. Tuning lives in `post/tiers.ts`.
- **Bloom** reproduces three's `UnrealBloomPass` as the app configured it
  (threshold 1.05, radius 0.3, five half-resolution levels with separable
  Gaussian blurs), so evening lamps and windows keep their wide glow. Strength
  is 0.06 on Balanced and 0.12 on Detailed.
- **Ambient occlusion** (Detailed only) is computed at half resolution from
  the scene render's depth buffer (1.5 ft world radius, fading out between 130
  and 190 ft) and kept gentle. Glass does not write depth, so while the scene
  is drawn with occlusion on, the glass materials clear the target's alpha
  where they cover it and the composite skips occlusion there
  (`collectGlassMaterials`, `PostPipeline.setOcclusionMask`); the materials'
  blending is put back straight after that one render.
- **No multisampled scene target.** `PostTier.samples` supports one, but it is
  0 on every preset: with MSAA the hairline gaps where wall segments meet (T
  junctions in the authored walls), which FXAA blurs away, show on every
  wall. Close those gaps in the wall builder before turning it on.
- **Cached sun shadows.** The sun only moves with the time of day, so its
  shadow map is redrawn on demand (`shadow-cache.ts`): on floor, time-of-day,
  season, layer and quality changes, when a snapshot is rebuilt or swapped, on
  every editor save, while the garage doors move, after a restored context,
  and whenever a per-frame fingerprint of the furniture transforms changes
  (which is how drags and the placement ghost are caught). Christmas and
  Halloween redraw it every frame because their casters are animated. New
  code that moves a nested caster must call `invalidateShadows()`.
- **Evening light budget.** The authored fixtures (house, landscape and
  holiday lights) are never rendered themselves. A pool of up to 10 point and
  6 spot lights stands in for whichever fixtures matter most to the current
  view, with hysteresis and short fades (`light-budget.ts`); fixtures outside
  the pool keep their emissive glow. The number of pool lights the renderer
  sees is stepped: none by day, 4 or 8 point lights when only a few fixtures
  are lit (holiday decorations by day), otherwise the whole pool. That bounds
  the lighting shader variants to a handful while a daytime holiday pays for
  the lights it shows, not for 16. Fixtures outside the building outline, and
  fixtures marked `userData.outdoors` in `data/house.js` (recessed entry,
  terrace and penthouse lights), count as exterior so the porch keeps a slot
  in street views.
- **Shader pre-warm.** Shortly after load the lighting variants that are not
  on screen (the full pool, and no pool) are compiled in idle slices, visible
  objects first, so the first Evening click does not recompile every lit
  material (`prewarmShaders`, on by default on desktops). A click that lands
  before the pre-warm has finished still compiles what is missing. It relies
  on three r185 internals and should be rechecked on a three upgrade.
- **Adaptive resolution.** `AdaptiveQuality` is fed real frame times. It
  ignores warm-up, hitches, hidden tabs and the seconds after a preset or
  time-of-day change, steps the pixel ratio down only after consecutive slow
  windows, takes a step back if it bought no frame rate, and waits
  progressively longer before each attempt to step up, and stops trying after
  three failed attempts until the preset, the canvas size or tab visibility
  changes, so a borderline machine settles instead of pumping. The scale
  multiplies the capped pixel ratio and never exceeds a preset's or a device's
  ceiling.
- **Frame pacing.** The camera and orbit damping follow real elapsed time;
  only particles, doors and seasonal animation are clamped to 0.05 s steps.

## Phones, tablets and low-memory devices

Phones, tablets and devices reporting 4 GB of memory or less ("constrained")
start on Smooth and cap every preset at a 1.5 pixel ratio and 2048-pixel
shadows, with no multisampled backbuffer. For them:

- Balanced and Detailed use the same single-pass chain with the bloom at
  quarter resolution, and ambient occlusion (8 taps) on Detailed only.
- The light pool is 6 point and 4 spot lights, and shaders are not pre-warmed
  (the other variant compiles at the first Evening click, as before).
- Snapshots use the same 24 MB budget with exclusive buffers: a level holds
  either its originals or its snapshot on the GPU, never both, and a level
  that goes back to its originals drops its snapshot.

## Lost WebGL context

A lost context stops the loop and emits `error`, which puts up the error
overlay. When the browser restores the context the controller rebuilds the
environment map and the snapshots, redraws the shadow map, resets the
pre-warm state, resumes, and emits `recovered` (forwarded by
`apps/web/src/scene/adapter.ts` as the `recovered` scene event). The shell
does not listen for it yet, so the overlay stays up until it is dismissed.

## Debug API

In development builds `window.CH` exposes the scene, camera, renderer, house
and editor, plus `start()`, `stop()`, `renderOnce()` (snapshots are brought up
to date first), `view(position, target)`, `setFloor`, `setTimeOfDay`,
`setQuality`, `setWalk` (no pointer lock), `invalidateShadows()`,
`getRenderStats()` (draw calls and triangles over every pass of the last
frame, programs, pixel ratio, adaptive scale, shadow redraws, active lights,
rendered light slots, pre-warm state), `getMergeReport()` and `snapshots`.

No remote models, textures or new runtime dependencies are needed. Mirrors use
the local environment map, and glass uses transparent physical materials;
neither is a ray-traced reflection of the actual room.

Verification: `npm run typecheck`, `npm test`, `npm run test -w @city-home/scene`,
`npm run build`, and `npm run test:e2e`. Review visual baseline changes after
intentional graphics edits. New procedural modules must also be listed in
`packages/scene/scripts/build.mjs` so production includes them.
