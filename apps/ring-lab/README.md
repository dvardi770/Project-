# Ring lab: ring and band builders, CAD configurator and render studio

## Ring builder and band builder (`configurator/`)

Two live 3D builders in which every part is made from measurements, so any combination fits and
nothing needs a CAD file per variant: an **engagement ring builder** and a **wedding band builder**
(one band, every option on one scrolling page).

- **Gem cuts** (`engine/cuts.mjs`) are made the way a cutter specifies them: each facet is a plane
  (its direction round the stone and its slope), and the stone is the space inside all of them. Round,
  oval, cushion and pear brilliants with excellent proportions (table 56%, crown 34.5°, pavilion
  40.75°, 8 bezel, 8 star, 16 upper-half, 8 main and 16 lower-half facets, faceted girdle), an
  emerald step cut, princess and marquise. Sizes come from carats: a 1 ct round is 6.4 mm, a 1 ct
  oval 7.7 × 5.6 mm, as real stones are (weights use each gem's density). A radiant is a brilliant
  on a cut-cornered rectangle; an asscher a square step cut with deep corners. A heart is not convex
  (the cleft between its lobes), so it is cut as its right half against a mirror at x = 0 and made of
  that half and its mirror image (`mirroredMesh`); its pavilion mains are angled to meet at one
  culet, as a cutter does for fancy shapes (about 57% deep; a 1 ct heart is about 7 mm). Side stones for
  three-stone rings add baguette, tapered baguette, trillion and half moon (`SIDE_SHAPES`). Accent
  stones use a simpler cut with 33 facets, since they are a few pixels across.
- **Ring parts** (`engine/ring.mjs`, `engine/geometry.mjs`): heads are prongs swept along curves
  round the stone's outline. Every prong head (4 and 6 prong, compass, double prong, claw, the
  halos, secret bezel) has no basket: its prongs sweep down past the pavilion and draw together
  into one slim stem on the band, with a fine rail hidden under the girdle (a hidden halo's collar
  or a bezel's rim does that job); a bezel's rim stands on four such arms. Only the tulip and three
  stone keep their own bases, and under cathedral arches the prongs (or a bezel's arms) close in a
  V. Halos of bold stones (about a fifth of the centre stone's width, 16 round a 1 ct round; both
  rings of a double halo) set tight round the centre stone, filled all the way round, with the
  centre's prongs rising through gaps between them; a secret halo (a small ring of stones round the
  stem's foot, facing out, resting on the band, the prongs diving inside it into the stem); a hidden
  halo under the girdle, out of sight from above (where a pear, marquise or heart narrows to a point, the stones
  stop short of it); bezels; and the tulip, four prongs each rising from an open wire petal, the
  petals crossing low down between the prongs. Three-stone heads are made as in a jeweller's CAD (a 10.3 mm
  round with tapered baguettes): one setting, not three baskets. The centre's flat lower ring lies
  on the finger where the band would be, so the centre stone sits low; straight prongs rise from
  it, with a flat collar from a third to two thirds of the way down the pavilion. Each side stone
  (any of ten shapes, a chosen size and lean, 0–60°) has a frame under its girdle whose inner end
  sits on the collar, level with it, so the baskets' lines run into each other; its inner prongs
  rise from the same lower ring. Baguettes slope down the shoulder to a plate on the band with a
  bar over their end; other shapes have outer prongs standing on the band. Under the head the band
  runs on into the lower ring as a bridge of its own cross-section, split by a slit (the airline)
  and thinning smoothly, with no step; the gallery under each side stone is open. Side stones
  default to the CAD's proportions and are never wider than three quarters of the centre stone
  or longer than nine tenths of it.
  Shanks are cross-sections swept round the finger (tapering,
  comfort fit, flutes, French and U-pavé, whose V or U cuts run through the band's sides under
  each stone, leaving split claws between them), twisted or braided wires, rows of pavé (beads
  over the stones' edges, shared between rows), and the eight-stone band: eight stones set flush in
  round seats with a bright-cut bevel, spread evenly (40° apart, the head making the ninth step). Cathedral shoulders
  are slim arches that leave the band and rise to a rail just under the girdle, with an open window
  under each; on prong heads the prongs run down to a V basket. Channel stones sit in a
  groove cut along the band, tables just below the walls that hold them (bands too). Every combination builds in 20–100 ms. Metal
  weight comes from the closed meshes' volume (a typical ring: 2.5–3.5 g), carats from each stone.
- **Weight** (`engine/weight.mjs`): the engines add up each closed piece's volume, then take off
  metal counted twice where pieces overlap (a prong rooted in its basket, arches on the band, a
  braid's strands) and the metal where stones sit (their seats), measured by rays along the finger
  only where pieces share space. Checked against a full ray count of every ring head and shank,
  band option and eternity style: within 0.6%. That is the weight of the engine's own model; a
  casting made from it weighs what its maker's CAD and finishing make it.
- **Weight sheet** (`src/weightSheet.mjs`, `pnpm --filter @jewelry/ring-lab weights [-- --json out.json]`):
  builds every head on every band, every head by stone shape and carat, every band by ring size,
  every wedding-band profile by width and every eternity setting by stone size (about 1,600 pieces,
  a minute), and gives their metal as mm³ so it reads as grams in any alloy. For setting making prices.
- **Maker pack** (`engine/maker.mjs`): what a model maker needs to make a piece the engines designed:
  `binaryStl` of the metal (each closed piece its own shell, millimetres, finger along z) and of the
  stones in their seats, and `makerSheet`: size, band widths and thicknesses, head, prongs, height,
  stones by size and grams per part. The dashboard's Workshop serves both for each foundry order.
- **Bands** (`engine/band.mjs`):
  - Form: ten profiles (including concave and stepped), width 2–10 mm in 0.1 mm steps, thickness
    matched to width or set, eight outlines (soft square, cushion, octagon, hexagon, oval, twist,
    ripple).
  - Metal: one to five sections across the band in even, wide-middle or slim-middle proportions,
    each with its own metal (yellow, white, rose, red, black gold, platinum) and finish (high polish,
    satin and cross brush, matte, sandblast, frost, hammered, Florentine, bark); seamless, fine-line,
    V-groove or raised joins; chamfer, shoulder, edge-line, milgrain or rope edges on either or both
    sides; decorative lines; a polished or matching inside, or a lining in another metal.
  - Stones: single, trio, a row across (straight or slanting), a row along (pavé, channel or flush;
    a quarter to all the way round; touching to spread), a raised collet, a tension slot, or a
    scatter (six patterns, repeated round the ring, in stones, gold beads or both), in nine colours,
    placed across and round the band.
  - Inscription inside in 14 typefaces (web fonts load when chosen), three sizes, placed anywhere
    round the inside, with symbols, and an optional hidden stone beside it.
  - Weights use the cross-section's area (Pappus), less the metal cut away for channels and slots:
    a 4 mm 14k band is about 5 g. Older shared links (layouts and diamond settings) still open.
- **Stage** (`engine/stage.mjs`), built for 60 frames per second on phones:
  - Stones: the diamond engine (`engine/diamond.mjs`). Each pixel follows light through the stone's
    own facet planes, with the exact Fresnel law of a dielectric at every facet (both
    polarisations; all of it reflected beyond the critical angle). While the ring turns, up to 7
    bounces and fire added where light leaves the stone (one trace). When it stops, the picture is
    refined over 14 steps with sub-pixel offsets; each step traces three wavelengths of visible light
    (one from each third of the spectrum) at the stone's refractive index for that wavelength
    (Cauchy's formula fitted to its index and dispersion), up to 10 bounces, and colours them with
    the CIE 1931 observer, balanced so that each step adds up to white: the rainbow flecks are real
    dispersion, the colours and sizes a camera sees. A heart is traced in its right half: light
    reaching the mirror carries on as its mirror image. The girdle is frosted, as on a real stone.
    Light from below the girdle comes back off the setting in its metal's colour (a stone in yellow
    gold warms a little), the metal found as the part nearest the stone.
  - The stones' studio is a photographer's light tent that stays put round the camera while the
    ring turns, as on a turntable, so every view is lit as a product photo is: bright round the
    camera and dimmer towards the far side, a few large bright panels, the lens a sharp-edged dark
    patch about 8° round, two dark rings round it (25° and 55° out) and 250 fine dark cards, placed
    by a fixed random sequence (the same on every device), white balanced a touch cool. Through the
    facets this gives the look of a jeweller's product photo: bright white facets, a crisp star of
    dark arrows round the stone's middle and fine dark slivers out to its edge. Stones get a sixth
    of their natural fire (accent stones a tenth): more reads as rainbow flecks all over the stone.
    Each panel and card is drawn once into a cube map as a small instanced square, so building it
    takes a moment on any phone.
  - Metal: the metal engine (`engine/metal.mjs`), physically based; finishes as normal maps at real
    scale (brushed ones anisotropic). Both builders and the shop's photos, 360° videos and live 3D
    use the soft studio (`studio: 'soft'`): a jeweller's light tent drawn once into a cube map from
    a formula (`METAL_STUDIO`; `studioAt` is its twin in plain JavaScript, tested). A white table
    under the ring, brightest straight down and dimmer towards the tent's wall, so the curve of a
    band sweeps through a full range of greys; a darker line where the table meets the wall;
    walls brighter behind the ring than at its sides, the top brightest; large soft lights at the
    sides and above; thin dark strips (a photographer's black cards); and a darker opening where
    the camera looks in. Like the stones' studio it turns with the camera, as on a turntable. The
    numbers were set by measuring the metal in real product photos (yellow, white and rose gold,
    platinum): the darkest, middle and brightest tones and their colour land in the photos' range.
    The ring's own reflection: from the middle of the finger hole the ring is drawn once per
    design into a cube map (each direction's nearest surface, its distance, normal and metal);
    the metal shader follows each reflection across the hole through it, so the inside of a band
    shows the band opposite, in its own colour, with a second bounce of the tent (a two-tone ring
    shows each metal in the other). The hole's middle is the circle through the band's inner
    surface, so a head cannot pull it off centre; a pair of bands or anything with metal in its
    middle gets no self-reflection. The inner surface skips the baked occlusion, which the
    reflection already accounts for. Darker reflections take the metal's colour more deeply, as
    light that has bounced off gold twice does (`RICHNESS`), keeping the same brightness. The
    alloys' colours (`METALS` in `materials.mjs`): an 18k yellow, a rose gold, a rhodium white and
    a slightly greyer platinum; `metalTones` can still override a metal's colour.
  - Ambient occlusion baked per vertex on the GPU each time the design changes: the design is
    seen from 64 directions and each metal vertex counts how much of the studio it can see, so
    crevices under the basket, between prongs and halo stones and inside the band are shaded as in
    a photo. A few directions are done per frame and the shading fades in, so a change never
    stalls the turning ring, and it costs nothing afterwards.
  - A contact shadow baked once per design; glow round the brightest sparkles; Khronos PBR Neutral
    tone mapping (made for product colours); 4× multisampling.
  - The resolution adapts to keep frames near 16 ms (`engine/resolution.mjs`): frames that rebuild
    the design or bake its shading are not counted, it comes back up once frames are on time on a
    60 Hz screen, and on a sharp screen it stays at one image pixel per point or more. Rendering
    stops when nothing changes or the stage is off screen, and shaders for every cut are compiled
    in the background.
  - In the ring builder the view stays where the shopper left it when a choice changes; the band
    builder turns to the inside for the inscription. Engraving is drawn into relief, colour and
    roughness maps on the band's inside.
- **Pages**: `ring-builder.html` and `band-builder.html`, mobile first (on phones the 3D is pinned
  at the top and only the menu scrolls), with drawn icons for every head and shank, a price breakdown,
  total carats and grams, share links, `?embed`, `?stats` (frames per second), and add-to-cart events
  for the store page. `engine/pricing.mjs` holds the sample price list.

Serve the folder with any static server (`npx serve configurator`) and open either page. Test:
`pnpm test` (cuts, rings, bands, prices) and `pnpm --filter @jewelry/ring-lab test:e2e` (both pages
in Chromium).

Not done in the builders yet: try-on on the shopper's hand (camera and hand tracking); server-side
pricing and the cart hand-off into Shopify/WooCommerce (the pages emit the design, specs and price);
a real stone from the diamond feed as the centre stone; frame rates measured on phones (built and
tested here only in software rendering, which has no GPU).

## CAD configurator and render studio

Built straight from the jeweller's CAD files: a live 3D viewer, an automatic fit check for
mixing heads and shanks, and a render studio that makes product photos from four angles and a
360° video for every metal, centre-stone shape and diamond colour. The ring builder shows the
renders and the 3D view for settings that have them (see "Rendered photos, 360° video and 3D"
in the main README).

- **Converter** (`src/convert.mjs`) reads Rhino / MatrixGold `.3dm` files with `rhino3dm`,
  keeps the visible `Metal*` and `Gem*` layers, and splits each ring into its **head** (the
  centre stone and what holds it) and its **shank** (the band, including pavé on it). It
  keeps the render meshes and exact surface normals saved in the file, and stones placed as
  blocks (one cut, many placements). It also works out, once:
  - ambient occlusion for every metal vertex (crevices under a halo or between prongs are
    darker, as in a photo);
  - each stone cut's facet planes (its convex hull) and whether the cut is convex.
- **Compact data** (`src/meshData.mjs`): positions quantised to 16 bits per mesh, octahedral
  normals and occlusion in a 12-byte vertex, compressed with meshoptimizer's codecs (the ones
  glTF's `EXT_meshopt_compression` uses). For the two test rings: 3.5 MB of base64 down to
  1.3 MB (0.8 MB gzipped). The viewer has its own copy of the decoder; keep them in step.
- **Fit check** (`src/fitCheck.mjs`) decides which heads may go on which shanks. Each
  uploaded ring is a known-good pair, so the original pair teaches the joint: the band
  surface the original head covers and the head surface the band supports. Another head
  fits when, after seating it (moving it up to 1.5 mm up or down), it covers at least 85%
  of the joint on both arms and its own joint rests on the band. 60–85% means a person
  should look; below that the mix is never offered. About 0.1 s per pair on one core.
- **Viewer** (`viewer/index.html`), three.js:
  - Metal: studio environment, the CAD's normals, baked occlusion.
  - Stones: ray traced in the shader through their real facets, with each stone's
    refractive index, colour absorption and dispersion (fire). Convex cuts are traced
    against their facet planes (exact and cheap); other cuts use a triangle BVH
    (`three-mesh-bvh`).
  - Smooth while moving (quality steps down when frames are slow), sharp when still
    (24 jittered full-quality frames averaged).
  - **Photo quality** button: path traces the metal with `three-gpu-pathtracer` (light
    bouncing between metal parts, computed shadows). Stones are held out and come from the
    still image: MatrixGold keeps stone seats as separate cutter objects, so the metal
    under each stone is solid and a path tracer would show the stones nearly black.
  - Mixes that don't fit are switched to a part that fits.
  - **Centre-stone shapes**: any cut found in the loaded files (round, oval, cushion…) can
    replace the centre stone. It is scaled to the head's seat (as large as fits in the original
    stone's outline, at the same girdle height). A head made for another shape would place its
    prongs differently, so this shows the stone, not a production head.
  - **Fancy colours**: yellow, pink and blue diamonds, besides sapphire, ruby and emerald.
  - **White product studio** (`studio: 'white'`): the ring and its shadow are laid over pure
    white after tone mapping. The metal is lit like a light tent: bright softboxes over a
    mid-grey surround and a bright table, with dark-grey cards (never black) for edge lines, so
    no turn of the ring shows black metal. Stones get their own darker, high-contrast lighting.
  - **Stones**: at each facet part of the light leaves and part reflects back inside (Fresnel),
    beyond the critical angle all of it, and the reflected part keeps going: that is the
    brilliance. Accent stones get softened fire, since a camera blends their few pixels.
  - **Finished images** average sub-pixel-shifted samples. After the first, each sample traces
    one of red, green or blue through the stones at a slightly varied index of refraction (fire
    across the spectrum at a third of the cost). `aperture` adds a little depth of field (the
    camera moves within the lens opening while the focus plane stays put) and `glare` a soft
    glow around the brightest sparkles. Stones draw only their front faces (mirrored placements
    get mirrored copies), which nearly halved render time.
  - **Views and pose**: angled, front, side and top, fitted to the ring's own surface points;
    `pose: 'flat'` lays the ring on its side as it would rest on a table (touching with band and
    head), and the `turntable` view films it from about 32° as it turns under fixed lights.
  - **Embed mode** (`index.html?embed&studio=white&head=&shank=&metal=&stone=&shape=&rotate=1`):
    only the stage, for the ring builder and the render studio page. Pages that frame it can
    change choices with `postMessage({ type: 'ring-viewer:set', options })`.
  - `window.ringViewer` lets scripts set a configuration (`show`, `prepare`), render a still
    right away (`renderNow`), path trace it (`photo`) and capture it (`capture`).
- **Render studio** (`src/renderMedia.mjs`): photos and 360° videos made with the ring
  builder's engine (`configurator/viewer.html`), so the shop's photos, video and live 3D match
  the builders. It renders the CAD rings in the folder (`rings.json`: each ring's own head and
  shank) and designs made from measurements (`designs.json`: the ring builder's options). A CAD
  ring keeps its metal exactly as designed; each of its stones is replaced by the builder's cut
  of the same shape in the same seat (`configurator/engine/cad.mjs`; baguettes, tapered baguettes,
  turned wide end first, trillions and half moons are known from MatrixGold's block names), so stones sparkle as in
  the builder and a centre stone of another shape can sit in the same seat. For each metal,
  shape and colour: four photos of the ring standing (WebP, 1200 px and half size) and a 360°
  turntable of it lying on its side, resting on band and head (720 px, 150 frames at 30 fps,
  H.264 MP4 at CRF 18 with `+faststart`, no audio, a seamless loop starting with the stone towards
  the camera, plus that first frame as a poster), and `media/manifest.json`. The folder gets
  `viewer.html`, its engine and `gallery.html`, so it is a complete render collection. Variants
  render most-wanted first; finished ones are skipped on a re-run. A run adds to the manifest
  rather than replacing it, so a long job can be split (one run per shape, or a metal added
  later) and every finished variant stays listed. Needs ffmpeg.
- **Live 3D for the ring builder** (`configurator/viewer.html`): one combo of a collection on the
  builder's stage, `viewer.html?embed&combo=…&metal=…&shape=…&colour=…`, read from the
  collection's manifest. The media renderer drives the same page (`window.studio`).
- **Render studio page** (`viewer/gallery.html`): a product page with the photos, thumbnails
  for the four angles, the 360° video and live 3D, and choices for setting, metal, shape and
  colour. Combinations not yet rendered are shown in live 3D.
- **Catalogue renderer** (`src/renderCatalogue.mjs`) drives the viewer in headless Chromium
  (Playwright) and saves a PNG of every fitting head and shank in each metal and stone, plus
  `catalogue/manifest.json`. The viewer shows them as a gallery.

## Running it

```
# rings.config.json, next to the .3dm files:
# [{ "file": "oval.3dm", "label": "3 oval file", "head": "Three-stone oval", "shank": "Plain band" }]
node src/convert.mjs path/to/rings.config.json out
node src/fitCheck.mjs out
node src/renderMedia.mjs out --metals white,yellow,rose --colours white,yellow,pink,blue --shapes all
npx serve out          # or any static server; open index.html (CAD lab), gallery.html (render studio)

# Settings made from measurements: a folder with designs.json, e.g.
# [{ "id": "round-halo", "label": "Round Halo", "design": { "head": "halo", "shank": "classic", "shape": "round", "carat": 1 } }]
node src/renderMedia.mjs catalog --metals white,yellow,rose --colours white
```

To serve renders to the ring builder, put each output folder in the API's `RENDERS_DIR` under a
collection name and set the setting's `renderKey` to `"<collection>/<combo id from the manifest>"`.

## Why it looks real and loads fast

- The approach is the one iJewel's batch renderer (BatchX) describes: a real-time engine renders
  every metal × stone × view as images and 360° turntables, with separate lighting for metal and
  for stones. Diamonds get their fire the way offline renderers such as Blender's Cycles fake it:
  red, green and blue bend by slightly different amounts.
- Shoppers never wait for rendering: they download finished files. Photos are WebP in two sizes
  (phones take the half-size one, about 5–40 KB on white); the 360° video is a short H.264 MP4
  that starts streaming at once and loads only when opened; the 3D engine loads only on request.

## Speed

Measured on the build machine, which has no GPU (Chromium's software renderer, 4 cores), with
the builder's engine: one variant (four 1200 px photos with 10 refinement steps each, and a
150-frame 720 px video) takes 1–2.5 minutes; the two CAD rings and eight designs in three metals
(30 variants) took about half an hour. The stones are most of the cost. A machine with a GPU
should be many times faster; pass Chromium flags that enable it through `RING_LAB_CHROMIUM_ARGS`.

The catalogue renderer serves the viewer's libraries from `node_modules`, so it needs no
internet access. It needs Playwright's Chromium (`npx playwright install chromium` on a new
machine) and renders in software by default, which is slow: on the build machine without a
GPU, 64 path-traced samples at 640 px took about a minute per image. On a machine with a
GPU, pass Chromium flags that enable it through `RING_LAB_CHROMIUM_ARGS`.

`pnpm test` at the repository root runs the fit check's test (box shapes instead of real CAD
files) and the compressed-data round-trip test.

## Not done

- Customer CAD files are not committed; keep them out of the repository.
- The split into head and shank is a placement rule tuned on two MatrixGold rings. Other
  designers' files may need the person uploading to confirm the split.
- The fit check has only been run on two real rings, which were not designed to share
  parts, so it has only been seen rejecting real mixes. Accepting a real interchangeable
  pair is covered by the unit test, not by real files.
- Photo mode reaches into `three-gpu-pathtracer` 0.0.23 only through its public API; the
  newer releases need a newer three.js than the viewer uses.
- Only tested in Chromium without a GPU; not yet on a phone.
- Shapes other than a head's own are fitted to its seat for display; production needs a head
  per shape. The fit check does not check stone shapes.
- Fancy-colour diamonds are not in the diamond data yet, so the ring builder always shows
  white diamonds; the render studio page offers all colours.
- No ring sizing.
