# W14 world-simulation integration verification — 2026-12-12

Dated record of the final integration gate for the world-simulation expansion
(W1–W13): one headless integration test driving a multi-settlement world
through a full simulated day, browser E2E evidence of visible needs, the
performance re-measurement under the M7.3 methodology, and the defect
inventory. Every figure comes from a real run in this development sandbox on
2026-12-12; where the environment could not produce a meaningful number, that
is stated instead of estimated.

## Environment, as observed

- Node v22.23.4, Vitest 5.1.2 (node environment), Vite build with rolldown.
- CPU: AMD Ryzen 7 H 255 w/ Radeon 780M Graphics, 16 logical processors
  reported, 28.2 GiB RAM. Same machine class as the M7.3 audit.
- **No GPU access.** WebGL runs through SwiftShader software rasterisation;
  a headless pop-120 draw measures 0.6 FPS (3 frames in 4823 ms). That floor
  belongs to the software stack, not the app, so no real-GPU FPS claim is made
  anywhere in this record.
- The system browser `/usr/bin/chromium` **now starts** in this sandbox (it
  crashed at startup during M7.3); E2E specs run against it via
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium` with writable
  HOME/XDG paths, which supersedes the M7.3 bundled-browser workaround.

## Integration: one world, one sim-day, every phenomenon (AC1)

`tests/integration/world-simulation.test.ts` builds one seeded live world
(`createLiveWorld`, seed 424242, population 300 — the default generator's
capital/elmwood/thornfield city+town+village) and steps the assembled
`stepTick` through a full simulated day (480 ticks of 0.5 s, hour fed 8am →
8am so commutes, leisure, and night all occur). Asserted together in one run:

- **Multi-settlement world**: the generated city holds all three tiers, with
  stations, one rail line per settlement link, and registered trains.
- **Needs accumulate**: mean need 0.136, highest need 0.267 after the day
  (needs spawn at zero; this is the W1 wiring inside the assembled world).
- **Commuters travel**: 52 cross-settlement commuters exist; 47 changed
  position by more than a world unit and their decision journals recorded 75
  work-kind journeys across the day.
- **Merchants trade**: 12 inter-settlement sales completed and logged within
  the single day (thornfield food surplus sold into capital and elmwood at
  positive margin), each record cross-settlement by construction.
- **Trains run**: every train's cumulative track distance was sampled per
  tick; the busiest covered far more than the 100-unit floor — shuttles that
  end where they started still demonstrably ran their lines.
- **Citizens visit landmarks**: arrival journals recorded visits to monument,
  ferris-wheel, and zoo placements during the day.

A second test replays two identically seeded worlds through the same day and
requires deep equality of the shared snapshot (positions, vehicles, buses,
cleanliness, utilities, waste) plus the signatures the snapshot does not carry
(needs mass, trade log, train states, journaled decisions): the determinism
contract holds over the full-day assembly. Both tests pass in ~1.6 s total.

## Browser E2E (AC2)

`tests/e2e/world.spec.ts`, driven through `vite preview` under the Pages base
path with the error collector attached:

- `live city renders the multi-settlement world without runtime errors` —
  boots `?seed=424242&population=120` unpaused, waits for the canvas and
  simulation controls, captures `w14-world-live-city.png`: terrain, roads,
  buildings, and the three settlement regions render; no page errors, console
  errors, or rejections.
- `citizen needs climb off zero in the observatory roster` — boots
  `?view=observatory&seed=424242&population=120&speed=4`, polls the Citizen
  roster until a `<Need> <n>%` subline with n ≥ 1 appears from live sim state,
  captures `w14-world-needs-roster.png`. Passes in ~8 s at speed 4.

Both specs pass; screenshots retained next to the existing E2E captures under
`tests/e2e/screenshots/` and published with the run's evidence.

## Performance (AC3)

`tests/perf/benchmark.test.ts` (M7.3 harness: 100 warm-up ticks, 900 measured
ticks, camera pinned at origin, hour 12 fixed), re-run on 2026-12-12 with the
expanded tick (merchant settlement/dispatch, transit, and rail now inside
`stepTick`):

| Population | Sim core (ungated)    | Live world full tick            |
| ---------- | --------------------- | ------------------------------- |
| 120        | 0.133 ms/tick (0.8 %) | 1.008 ms/tick (6.0 % of frame)  |
| 500        | 0.459 ms/tick (2.7 %) | 3.684 ms/tick (22.1 % of frame) |
| 1,000      | 0.983 ms/tick (5.9 %) | 7.553 ms/tick (45.2 % of frame) |

Degradation from 120 → 500 → 1,000 is gradual and stays far inside a real-time
budget: even at 1,000 citizens a full assembled tick costs ~7.6 ms, less than
half one 60 fps frame of _simulation_ work. These figures are higher than the
pre-expansion M7.3 measurement (≤3.2 % at 1,000) because the tick now carries
the W8/W10/W12 systems and audit conditions differ; the increase is reported
rather than argued away.

**The card's "≥30 FPS at pop 120" cannot be honestly measured here.** Headless
SwiftShader draws the whole city at ~0.6 FPS regardless of scene complexity
(the W5 terrain-perf spec encodes the same floor), and the sandbox has no GPU.
What is measured and claimed instead: simulation throughput at every §15 scale
target with large margin, and a rendering loop that keeps advancing (frame-loop
liveness asserted, exact FPS deliberately not fabricated). Real-GPU FPS remains
an open item for `?perf=1` on capable hardware, as M7.3 left it.

## Defect inventory (AC4)

- **No critical simulation defects found.** The complete pre-existing suite
  (93 files, 747 tests) passed before the new specs were added, and the new
  integration and E2E tests passed on their first run against unmodified
  `src/` — no source fix was needed, so `CHANGELOG.md` gains no entry (a
  verification pass has no user-visible outcome of its own).
- **One E2E harness defect found and fixed (test-side, not sim-side).**
  `tests/e2e/health.spec.ts`'s save/load/reset round-trip timed out twice:
  after a world regenerates, the post-expansion scene draws ~0.7 FPS under
  SwiftShader (~1.5 s per frame), so Playwright's "two consecutive stable
  frames" click-actionability wait starved, and the three navigations this
  test drives (boot, New World, Load) overflowed the default 120 s budget.
  A direct browser probe confirmed the app itself is healthy: the Load
  button's box never moved and the click completes when given headroom. The
  test now dispatches its four management-panel action clicks with `force`
  (real handlers still fire) and doubles its budget via `test.slow()`; every
  assertion still reads genuine post-action state, and it passes in ~3 min.
- **Observations documented, not defects:**
  - No citizen boarded a train during the single probe day at pop 300 (rail
    ride records stayed empty) while trains themselves ran the schedule. Rail
    choice requires a trip request whose estimate beats an alternative; within
    one day at this population nobody triggered one. Scheduled train service
    itself is proven by the integration test.
  - Merchant fleets are small (two trucks on this seed); twelve completed
    round trips in one day is the system working as designed, not a bottleneck
    claim.
  - Real-GPU frame rate: unverified, per the caveat above and
    [limitations.md](../limitations.md).

## Regression status (AC6)

Full checks after the change set, all on 2026-12-12:

- `npm test` — 94 files / 749 tests passed, including the new integration
  spec (~2 min).
- `npm run check` — prettier, build, html-validate, eslint: exit 0.
- Playwright under `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium`:
  `smoke` (4 passed), `world` (2 passed), `terrain-perf` (1 passed), and
  `health` (3 passed, the round-trip after the harness fix above).

Determinism holds end to end: `tests/sim/determinism.test.ts` and the new
full-day replay test both pass.

## Files changed by this pass

- `tests/integration/world-simulation.test.ts` (new) — the AC1 gate and the
  full-day determinism replay.
- `tests/e2e/world.spec.ts` (new) — the AC2 browser gate with screenshot
  evidence.
- `tests/e2e/health.spec.ts` — forced panel clicks and a doubled test budget
  in the save/load/reset round-trip (harness fix above); no assertion
  weakened.
- `docs/audits/w14-world-integration-verification.md` (this record).
- `docs/README.md` — index line for this record.
- `docs/limitations.md` — shipped-tick description brought current (needs,
  merchants, trains now step); performance claims re-cited to this audit;
  browser-startup caveat corrected.
- `docs/architecture.md` — owner lines added for the road network, trade, and
  rail subsystems; the live-world line now names trade.
- `docs/simulation-model.md` — rail section added, live-tick sequence includes
  rail advance, stale shuttle speed corrected to the code's 30 units/s.
- `docs/shared-interfaces.md` — live-world intro, ordered-step contract, and
  member table include the trade/rail surfaces.
