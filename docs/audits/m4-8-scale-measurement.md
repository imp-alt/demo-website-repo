# M4.8 scale measurement — 2026-12-10

Dated record of what was actually measured when the reference slice grew to
the scale target (§15: 500–1,000 persistent inhabitants, hundreds of
buildings, adaptive detail). This is a point-in-time investigation, not
current truth; later hardware or tuning supersedes the numbers here.

## Environment

- Headless Linux sandbox: 2 CPU cores, no GPU (software rendering only).
- Node 22, Vitest 5.1.2, run on the project worktree.
- Simulation measured headlessly through `tests/sim/scale.test.ts`, which
  assembles the real scale world (`createScaleCityWorld`) and steps it with
  the real `PopulationSim` — no renderer involved.

## Measured simulation throughput

Ticks at dt = 0.1 s, decision cadence 12 ticks, seed 424242, world definition
`scale-city` (10×10 road lines → 81 blocks):

| Population | Buildings | Ticks stepped | Total time | Per-tick cost |
| ---------- | --------- | ------------- | ---------- | ------------- |
| 500        | 232       | 600           | 378.9 ms   | 0.316 ms/tick |
| 1,000      | 232       | 1,000         | 560.8 ms   | 0.561 ms/tick |

At the app's 10 Hz clock, one full-population tick costs ~0.6 % of a 16.7 ms
frame budget for 1,000 citizens on this sandbox — the simulation core is not
the scaling bottleneck; rendering is, which is why the crowd draws through a
single instanced batch gated by frustum culling, LOD bands, and the frame
budget's adaptive level (`src/render/crowd.ts`,
`src/render/perf/frame-budget.ts`).

## FPS acceptance — not measurable here

The card asks for ~30–60 FPS "during normal observation". This environment
has no GPU and the verification runs headless, so **no real FPS figure was
measured and none is claimed**. What ships instead:

- An opt-in live readout (`?perf=1`) showing observed FPS, smoothed frame
  time, adaptive detail level, population, building count, and seed, fed by
  a rolling frame-time tracker (`FrameBudget`). Numbers shown there are
  measured on the observer's own hardware.
- The adaptive governor lowers render distance and stretches decision
  cadence when frames run long, and restores them when they recover, so slow
  hardware degrades detail rather than framerate.

Browser-level FPS verification belongs to the E2E/benchmark milestones
(M7.1/M7.3) where a real browser stack exists; that check could not be run
for this card.

## Browser smoke — headless Chromium (software GL)

The built bundle was loaded in headless Chromium (SwiftShader, 2 cores):

- The scale city renders with no console or page errors: 232 buildings,
  roads, furniture, vegetation, and the instanced crowd batch all present.
- `?perf=1` shows the readout (`FPS · ms/frame · detail level · population
· buildings · seed`); without the flag the overlay stays hidden.
- Under software rasterisation every frame costs ~650 ms, so the governor
  correctly settles at `minimal` detail — live confirmation that adaptive
  degradation works, and further proof that no honest FPS figure exists for
  this environment.

## Checks that could not be run

- Real-GPU frame rate in a browser with WebGL acceleration (no GPU here).
- Behaviour under several-thousand citizens (explicitly out of scope:
  stretch exclusion on the card).
