# M6.1 atmosphere perf measurement — 2026-12-11

Dated record of what was actually measured when atmospheric effects (fog,
ambient occlusion, one subtle post pass) landed in the Live City view. This is
a point-in-time investigation, not current truth; later hardware or tuning
supersedes the numbers here.

## Environment

- Headless Linux sandbox: 2 CPU cores, no GPU (Chromium with software GL).
- Node 22; measurements on the project worktree at the built `dist/` bundle.

## Per-frame CPU cost of the atmosphere module

The only atmosphere work that runs every frame regardless of adaptive level
is the fog-parameter derivation (`computeAtmosphereState`) plus a uniform copy
into the scene fog:

| Measurement                        | Result                           |
| ---------------------------------- | -------------------------------- |
| `computeAtmosphereState` call cost | ~38 ns/call (1M calls, warm JIT) |

At 38 ns per frame the pure math costs about 0.0002 % of a 16.7 ms frame
budget; the FogExp2 uniforms themselves are a handful of instructions per
fragment already present in every standard material. The measurable CPU-side
cost of owning this module is effectively zero.

## Post-chain structure (why it cannot tank the frame rate)

The EffectComposer chain (scene render → GTAO normal+AO+denoise passes →
output pass) exists **only** while the frame governor holds the `full`
adaptive level. At `reduced`/`minimal` the chain is disposed — freeing its
render targets and shader programs — and frames draw plain with fog only. If
the GL context cannot host the passes, construction fails once and the system
sticks to plain rendering for its lifetime instead of retrying or throwing.
So the expensive path is only ever taken when observed frames prove there is
headroom for it.

## Browser smoke — headless Chromium (software GL)

The built bundle was loaded with `?perf=1&seed=424242` (1,000 citizens, 232
buildings):

- Zero console errors and zero page errors with fog and the AO chain active;
  no shader-compilation failures from the post passes under SwiftShader.
- Early frames render through the composer path at full detail; under software
  rasterisation the governor settles to `reduced`, then `minimal` (overlay
  read ~750–6,200 ms/frame), so the plain-render degradation path is exercised
  live on every slow machine — confirmed working, city still fully visible.
- Screenshots at 14:54 (day) and after jumping the time slider to 18:36
  (dusk/night) show the fog colour tracking the sky with no colour shift:
  the output pass preserves the palette exactly, and nothing obscures the
  buildings.

## Real-GPU FPS — not measurable here

This environment has no GPU, so **no real-FPS delta for the post chain was
measured and none is claimed** (same limitation as the M4.8 audit). What ships
instead:

- The opt-in `?perf=1` readout shows observed FPS, smoothed frame time, and
  the adaptive detail level on the observer's own hardware; the atmosphere
  chain's cost shows up directly there because it only runs while the level
  reads `full`.
- Screenshots from the smoke run: `atmo-day.png`, `atmo-dusk.png` (published
  with this card's delivery).

## Checks that could not be run

- Frame-rate comparison of composer vs plain rendering on real GPU hardware.
- Visual QA of the AO pass at native resolution on an accelerated display
  (software GL settles below the level that hosts the chain).
