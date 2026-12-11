# M6.5 visual QA pass — 2026-12-11

Dated record of the rendered-screenshot review that gates milestone 6: what was
captured, how each frame was judged against the art direction and the §24
criteria (composition, hierarchy, color harmony, lighting, scale, detail,
day/night presentation, aesthetic cohesion), and the refinement tasks the
shortcomings produced. This is a point-in-time investigation; a later capture
run supersedes the frames here. Fixes for the listed tasks are their own cards,
not part of this pass.

## Environment and capture method

- Headless Linux sandbox: 2 CPU cores, no GPU; Chromium under software GL
  (SwiftShader). The post-processing chain settles below `full` as documented
  in [m6-1-atmosphere-perf.md](m6-1-atmosphere-perf.md), so frames show the
  fog-only degradation path, not the full AO chain.
- Built bundle (`npm run build`, `vite preview`) at a fixed viewport of
  1600×900, deterministic URL state: `?seed=424242&paused=1` throughout.
- Views captured, by filename as published with the card:
  - `wide-day.png` — orbit over the whole city at the default day hour (14:00).
  - `night.png` — same pose with the time-of-day slider driven to 22:00.
  - `street-level.png` — eye-height camera pose (`cx/cy/cz`, `tx/ty/tz` URL
    params) looking down a street corridor with a shopfront and a citizen
    cluster.
  - `citizen-inspection.png` — orbit pose with citizen `citizen-983` selected
    and the inspection panel open. Selection was driven by synthetic pointer
    press/release pairs dispatched on the canvas; trusted input events proved
    too slow per-click under software GL to sweep the screen otherwise.
  - `subsystem-observatory.png`, `subsystem-economic.png`,
    `subsystem-scenarios.png` — the DOM subsystem views via `?view=`.
- No console or page errors except OrbitControls' `setPointerCapture`
  complaints caused by the synthetic pointer ids used for selection sweeping;
  those are an artifact of the capture harness, not of the app.

## View-by-view review

### wide-day.png — composition, hierarchy, color harmony, scale

The diorama reads correctly from orbit: warm cream and terracotta housing,
glass-and-steel towers, shopfront strips with awnings, road grid with dashed
centre lines, street lamps, benches, bins, and varied tree forms. Scale cues
are coherent (pedestrian-scale shops vs mid-rise vs towers) and nothing uses a
flat gray primary surface, so the "no gray cubes" rule holds at this distance.
Hierarchy problem: two dark slabs — the always-on overlay legend bottom-left
and the persistence bar top-right — plus the control bar compete with the
scene for attention, and the leftover starter hero text sits across the sky
(see task R1). Color harmony is good: saturated warm palette against a clean
sky blue, fog tracking the sky without colour shift.

### night.png — lighting, day/night presentation

Window emissives read clearly and lamp points follow the road grid, but the
frame loses its mid-tones: unlit facades fall to near-black, the roads are
almost pure black with no pool of light under the lamps, and the grass keeps
a flat dark green. At 22:00 the city stops reading as a lit miniature model
and starts reading as silhouettes (task R3). The sky is a flat navy field with
no gradient or stars, which is acceptable minimalism but contributes to the
emptiness.

### street-level.png — detail, scale, material fidelity

At eye height the asset detail holds up: window insets, door steps, planter
boxes, chimney caps, awning posts, bench slats, bin lids, and two tree forms.
Citizens appear as coloured capsules at believable human scale next to doors.
Two material faults show here: the road surface renders near-black instead of
the muted warm-grey asphalt the art direction names (task R4), and citizen
capsules are single-material pills with no second palette colour at close
range (task R8). The foreground block face is unbroken flat grass where no
path or lot edge breaks it up (folded into R4's material pass).

### citizen-inspection.png — hierarchy, cohesion

The inspection panel is quiet, legible, and correctly layered above the scene:
name and subtitle, WHO/WHERE/WHAT/WHY sections, NEEDS bars, HISTORY empty
state. Hierarchy inside the panel is good. Cohesion fault lives outside it: the
panel's dark theme matches the live-view chrome, while the DOM subsystem views
ship a completely different light theme (see cohesion note below).

### subsystem-observatory.png / subsystem-economic.png / subsystem-scenarios.png

Composition and typography are clean: roster list with detail card, tabular
economic panels, and an even scenario card grid. Three faults: the observatory
roster repeats the same first names back-to-back ("Ines", "Kira"), which
undercuts the per-resident storytelling the view exists for (task R5); the
economic employment table shows all 1,000 residents assigned to old town and
zero elsewhere, so four of its rows render as dead zeros and the table reads
unfinished (task R6); and the scenario grid's third row uses wider cards than
rows one and two, so columns do not align across the page (task R7). The light
theme itself is a deliberate data-panel choice and is accepted.

### Aesthetic cohesion across views

Two visual languages coexist: dark translucent chrome over the 3D diorama, and
a flat light theme for the DOM views. Within each language the surfaces, type,
and spacing are consistent, and the boundary between them is a navigation
choice rather than a clash — accepted. What breaks cohesion is the leftover
starter hero in the live view (R1) and the always-on legend slab (R2), both of
which look like development scaffolding rather than product.

## Placeholder-look verdict

**A default/placeholder look remains and is not accepted.** `index.html` still
ships the Vite starter `<main>` hero ("Hello, world!" plus the TypeScript/Vite/
Three.js subtitle) and it renders on top of every live-city frame
(`wide-day.png`, `night.png`, `street-level.png`, `citizen-inspection.png`).
The DOM subsystem views cover it with an opaque background, which is why they
look clean. This is task R1 and it blocks the acceptance criterion on its own.
Apart from that hero, no mesh or panel reads as an untextured placeholder:
every asset carries palette colours and type-signalling geometry.

## Refinement tasks

Severity: high = blocks shipping; medium = visible craft defect; low = polish.

1. **R1 · high · all live-city views** — Remove the Vite starter hero from
   `index.html` (heading and subtitle markup and its `main` styles); keep the
   document title meaningful. The hero currently overlaps the 3D scene on every
   live-view frame.
2. **R2 · medium · live-city views** — The overlay legend (five unchecked
   checkboxes plus caption) is mounted permanently and floats over the scene
   even when no overlay is active. Hide it until an overlay is enabled, or dock
   it inside the controls bar, and constrain its width so the caption cannot
   run to the viewport edge.
3. **R3 · medium · night** — Night falls to silhouette: raise ambient/hemisphere
   fill after dusk and add warm light pools under street lamps so facades,
   roads, and foliage keep readable form at 22:00. Optional: a subtle sky
   gradient or star field instead of the flat navy.
4. **R4 · low · street-level** — Road and ground materials drift from the art
   direction: asphalt renders near-black instead of muted warm grey, and large
   grass faces stay unbroken. Tune road albedo/lighting response and add lot
   edges or path breaks on long grass runs.
5. **R5 · medium · citizen observatory** — Resident name pool is too small for
   1,000 inhabitants: identical first names repeat adjacently in the roster.
   Widen the pool or disambiguate (initials/surnames) so residents read as
   individuals.
6. **R6 · medium · economic observatory** — Employment starts fully concentrated
   in old town (1,000 employed there, 0 in every other district), rendering
   three dead zero rows. Either distribute workers across districts at world
   generation or label the starting state honestly in the view.
7. **R7 · low · scenarios** — Scenario card grid changes column width between
   rows; pin equal-width columns across the whole grid.
8. **R8 · low · street-level** — Citizen capsules are single-colour pills at
   close range; give each citizen a second palette colour (body plus head or
   accent) per the art direction's two-colour asset rule.

## Checks that could not be run

- Visual QA on an accelerated display or real GPU: software GL here, so the
  full AO/post chain never hosted during capture (same limitation as M4.8 and
  M6.1 audits).
- Live simulation motion in frames: every capture ran `paused=1` for
  determinism, so pedestrian flow, vehicle movement, and animation smoothness
  were reviewed only through the M6.3 card's own checks, not re-judged here.
