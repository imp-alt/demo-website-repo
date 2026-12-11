# M7.3 performance verification — 2026-12-11

Dated record of what was actually measured for the performance card:
simulation throughput at the §15 scale targets (100+ and 500–1,000
inhabitants), system behaviour at those populations, and the frame-rate
question. Every figure below comes from a real run in this development
sandbox on 2026-12-11; where the environment could not produce a meaningful
number, that is stated instead of estimated. Nothing is carried over from
older audits — hardware differs.

## Environment, as observed

- CPU: AMD Ryzen 7 H 255 w/ Radeon 780M Graphics. `/proc/cpuinfo` lists 16
  logical processors; the sandbox cpuset exposes 4 to processes (`nproc` = 4,
  affinity `0,2,9,11`) and the cgroup quota is `cpu.max = 100000 100000`.
- Memory: 28.2 GiB (`os.totalmem()`; `free` reports 28868 MiB total).
- OS: Linux 6.8.12-9-pve x86_64 in a container with two seccomp filters
  active.
- Toolchain: Node v22.23.4, Vitest 5.1.2 (node environment), Vite build with
  rolldown (the usual >500 kB chunk warning; bundle built in 190 ms).
- **No GPU access.** WebGL runs through SwiftShader software rasterisation:
  `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader
driver)`.
- The system browser `/usr/bin/chromium` (Chromium 156.0.8078.129, Debian)
  **crashes at startup in this sandbox**: its crashpad handler fails with
  `chrome_crashpad_handler: --database is required` and the process dies with
  SIGTRAP (exit 133). Reproduced with `--headless=new`, plain `--headless`,
  under Xvfb (`DISPLAY=:99`), invoking `/usr/lib/chromium/chromium` directly,
  and with `--single-process` / `--no-zygote` variants; `--version` works, so
  the failure is in browser start-up, not the wrapper.
- Browser data therefore comes from **Chromium 158.0.8127.0**, the Linux build
  bundled inside the npm package `@sparticuz/chromium@158.0.1` (installed under
  `/tmp`, extracted to `/tmp/chromium`), driven by the globally installed
  `playwright-core` 1.63.0 with the package's own launch args
  (`--use-angle=swiftshader --enable-unsafe-swiftshader --in-process-gpu
--no-sandbox`, headless shell mode). Same software-rasteriser class as the
  M4.6/M4.8/M6.1 audits, different binary provenance — recorded as an
  environment limitation, not as the system browser.

## Conditions

- World: `SCALE_CITY_DEFINITION` ("scale-city": 10×10 road lines, 480×480 map,
  five districts) through `createScaleCityWorld` / `createLiveWorld`, seed
  424242 (the app's `DEFAULT_SCALE_SEED`). All three populations render the
  same 232-building city; only the population varies.
- Sim windows: dt = 0.1 s per tick (the 10 Hz live-world clock), 100 untimed
  warm-up ticks absorbing JIT start-up, then 900 measured ticks (90 simulated
  seconds) per window. The live-world harness pins the camera at the world
  origin `(0, 0, 0)` and hour 12.0 every tick, so distance-band gating and
  traffic demand are identical across populations.
- Commands: `npx vitest run tests/perf/benchmark.test.ts` (the `[m7.3]` log
  lines transcribed below); `npm run build` plus `vite preview --port 4173`;
  a temporary in-page sampler loaded
  `http://localhost:4173/demo-website-repo/?perf=1` (the app default: 1,000
  citizens, seed 424242), waited for first paint plus 10 s for the governor to
  settle, sampled `requestAnimationFrame` deltas for at most 20 s / 60 frames,
  read the app's own `?perf=1` overlay, collected console/page errors, and took
  a screenshot. The sampler is deliberately not committed: the browser-E2E
  milestone owns the permanent browser stack.
- The simulation is deterministic per seed, so the liveness counts (movers,
  journeys, deferred steps) reproduce on any machine; only the millisecond
  figures depend on this hardware.

## Measured simulation throughput

`tests/perf/benchmark.test.ts`, run 2026-12-11T18:10:31Z (suite time 2.80 s).
"Core" = the ungated `PopulationSim` (every citizen steps every tick).
"Full tick" = the assembled live world's exact `stepTick` sequence the app
runs each frame: banded population stepping, traffic hour feed, vehicles,
transit, cleanliness, utilities.

| Population | Harness   | Ticks | Total ms | ms/tick | % of 16.7 ms frame | Movers | Journeys journaled | Agent-steps deferred |
| ---------- | --------- | ----- | -------- | ------- | ------------------ | ------ | ------------------ | -------------------- |
| 120        | core      | 900   | 37.1     | 0.041   | 0.2 %              | 119    | 123                | —                    |
| 120        | full tick | 900   | 123.9    | 0.138   | 0.8 %              | 120    | 134                | 69,564               |
| 500        | core      | 900   | 144.8    | 0.161   | 1.0 %              | 497    | 523                | —                    |
| 500        | full tick | 900   | 249.2    | 0.277   | 1.7 %              | 499    | 544                | 285,606              |
| 1,000      | core      | 900   | 275.6    | 0.306   | 1.8 %              | 994    | 1,044              | —                    |
| 1,000      | full tick | 900   | 475.3    | 0.528   | 3.2 %              | 998    | 1,081              | 563,679              |

Journeys are the entries currently held in the per-citizen bounded decision
journals (cap 16 each) — a liveness signal, not a cumulative count. Deferred
agent-steps are the distance bands banking skipped updates for distant
citizens (replayed on their due ticks), which is why the full-tick column also
shows near-full mover counts despite gating.

Derived from those measurements (arithmetic, not new runs): the full-system
tick steps 90 simulated seconds in 0.475 s wall clock ≈ **189× real time** at
1,000 citizens, and the ungated core ≈ 327×. Even the heaviest measured
configuration spends 3.2 % of one 60 fps frame on simulation.

**Verdict against the §15 throughput target: met, with wide margin, on this
hardware.** The sim core is not the scaling bottleneck at 500–1,000
inhabitants; the direction matches M4.8 (0.561 ms/tick core at pop 1,000 on
that 2-core sandbox — single-threaded work does not scale with cores).

## Measured browser behaviour (software GL — environment limitation)

From the 2026-12-11T18:15:22Z run at the app default (1,000 citizens, seed
424242, 1600×900 viewport):

- The scale city renders completely with **zero console or page errors** over
  the whole run (load + 10 s settle + 20 s sampling + screenshot). Screenshot
  saved with this audit's evidence pack.
- Sampler: 22 frames in 20.3 s; deltas min −4.2 ms (one timestamp-jitter
  artifact), median 716.6 ms, p95 3,816.5 ms, max 4,816.5 ms → derived 1.4 fps
  (from median) / 1.08 fps (from mean).
- The app's own governor readout at sample end: `1 FPS · 1475.6 ms/frame ·
detail: minimal · 1000 citizens · 232 buildings · seed 424242` (the smoothed
  estimate wandered between ~860 and ~1,476 ms/frame while converging; the
  screenshot caught 859.5).
- The in-page day/night clock advanced during the run (time readout reached
  15:58), confirming the simulation genuinely stepped inside the browser.

These figures measure the sandbox's software rasteriser and CPU quota, **not**
the scene's cost on real hardware. What they do verify: the app boots and
renders the 1,000-citizen target cleanly, and the adaptive governor settles at
`minimal` detail under sustained multi-second frames instead of stalling —
graceful degradation working as designed (`src/render/perf/frame-budget.ts`
thresholds).

## FPS verdict

The ~30–60 FPS "during normal observation" goal quoted by earlier audits
cannot be honestly verified in this environment: there is no GPU, WebGL is
software-only, and the system Chromium cannot start here at all. **No real-FPS
figure is claimed.** What ships instead, unchanged and pointer-documented:

- The opt-in `?perf=1` readout (observed FPS, smoothed ms/frame, adaptive
  detail level, population, buildings, seed), fed by the rolling `FrameBudget`
  tracker — observers on real hardware get their own measured numbers from it.
- The adaptive governor stretches decision cadence and drops render detail
  when frames run long and restores them when they recover, demonstrated live
  above at `minimal`.
- The sim-side share of the frame budget is measured and small (≤3.2 % at
  pop 1,000), so on real hardware a low frame rate would not originate in sim
  work unless a fresh measurement says otherwise (the M4.10 revisit trigger).

## Checks that could not be run

- Real-GPU frame rate with WebGL acceleration (no GPU; system Chromium
  crashes at start-up — see Environment).
- Behaviour beyond several thousand citizens (M4.8's explicit stretch
  exclusion).
- Multi-minute soak / memory-leak observation (windows were bounded by design;
  the benchmark adds seconds to the CI suite, not minutes).
- A committed browser harness: none added, to avoid competing with the
  browser-E2E milestone's stack; the sampler above is a temporary script.

## Reproducing

```sh
npm ci
npx vitest run tests/perf/benchmark.test.ts  # the [m7.3] lines above
npm run build && npx vite preview --port 4173
# browser pass (temporary sampler): load http://localhost:4173/demo-website-repo/?perf=1,
# sample rAF deltas <= 20 s, read the overlay, collect errors, screenshot
```

The benchmark itself lives at `tests/perf/benchmark.test.ts`: measurement-only,
generous sanity bounds, never tight timings, following the
`tests/sim/perf/task-cost.test.ts` precedent.
