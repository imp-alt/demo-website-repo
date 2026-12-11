# Known Limitations and Future Improvements

An honest inventory of what the simulation does **not** do, what was not
verified, and where the obvious next steps point. Every item traces to source
comments, existing docs, or dated audit records; nothing here claims a feature
that was not built or measured.

## Scope exclusions in the model

These are declared boundaries, not gaps awaiting a fix — the subsystems state
them and the docs repeat them:

- **No power-grid simulation.** Utilities are a capacity model: supply capacity
  per utility, outages, per-building consumption, derived availability
  (`src/sim/municipal/utilities`). There is no grid topology, routing, or
  cascading-failure physics.
- **No tax policy.** The municipal budget accrues tax and fee income and service
  spending, with disruptions cutting funding (`src/sim/municipal/budget`); there
  is no model of setting, changing, or evading taxes.
- **Deep transit scheduling excluded.** Buses loop fixed routes between stops
  generated from transport facilities (`src/sim/transit`); timetables, headways,
  and demand-responsive routing are out of scope.
- **Waste generation does not collect.** The generation subsystem fills storage
  and visibly refuses overflow; withdrawal belongs to the collection subsystem
  (`src/sim/waste/generation`, `src/sim/waste/collection`).

## What the shipped live experience steps

The live world's `stepTick` sequence drives population journeys, clock, traffic,
vehicles, transit, cleanliness, and utilities. The deeper economy, production,
employment, shortage, budget, disruption, and waste generation/collection/
processing subsystems are library-level modules with their own step APIs: they
are exercised by the unit and integration suites under `tests/sim` and
`tests/integration`, and their state is readable through the observer views,
but the live-world tick does not advance them each frame. Seeing them act
together means driving their assemblies directly (as the tests do) or extending
the tick sequence.

## Entry points not yet wired

`src/main.ts` mounts Live City plus `?view=observatory`, `?view=economic`, and
`?view=scenarios`. The Transportation Center, Municipal Services, Buildings and
Districts, City Chronicle, and Simulation Laboratory panels exist as modules
over the shared world but have no entry point yet; full view navigation with
state hand-off is being delivered separately (see the M5.14 card and the note in
`src/main.ts`). Observer-panel behaviour described in
[architecture.md](architecture.md) is real but reached by mounting those
modules, not by URL alone.

## Performance claims and what could not be verified

- **Real-hardware frame rate: unverified.** The development sandbox has no GPU,
  WebGL runs through software rasterisation, and the system browser could not
  start, so no real-FPS figure is claimed anywhere. The ~30–60 FPS goal quoted
  by older milestones remains unverifiable in that environment; observers on
  real hardware get their own measured numbers from the opt-in `?perf=1`
  readout. Full detail:
  [audits/m7-3-performance-verification.md](audits/m7-3-performance-verification.md).
- **Simulation throughput: measured, with margin.** At 1,000 citizens the full
  assembled tick spends ≤3.2 % of one 60 fps frame on simulation work (same
  audit). The sim core is not the scaling bottleneck at the §15 targets; a low
  frame rate on real hardware would not originate in sim work unless a fresh
  measurement says otherwise.
- **Populations beyond several thousand citizens: untested.** Behaviour above
  the tested range was explicitly out of the scale-measurement scope (M4.8,
  recorded in [audits/m4-8-scale-measurement.md](audits/m4-8-scale-measurement.md)).
- **No long soak.** Multi-minute runs and memory-leak observation were outside
  the bounded benchmark windows; no leak-freedom claim is made.
- **Determinism covers simulation, not timing.** Given the same seed and step
  sequence, liveness counts reproduce across machines; millisecond figures in
  audits depend on the recording hardware and are not portable claims.

## Platform limits

- **Static site, no server.** Everything runs client-side; persistence is
  localStorage plus URL state ([persistence-format.md](persistence-format.md)).
  There is no account, sync, or multi-device state, and adding a server is
  contrary to this repository's rules.
- **Single shared world per page load.** One `LiveWorld` instance per load with
  one mounted view; there is no split-screen, multiplayer, or multiple-simultaneous-
  cities mode.
- **Journal bounds discard history.** Citizen journey/arrival journals (16
  entries default), economic events, and the activity log are bounded in memory;
  older entries drop. Anything requiring unbounded history needs a new
  persistence path, which does not exist.

## Future improvements

Intent lines only; durable project-level intent lives in
[roadmap.md](roadmap.md), and none of these is behaviour today:

- Verify and publish real-hardware FPS via the `?perf=1` readout once a GPU-
  capable environment exists.
- Extend the live-world tick (or a scenario harness over it) so the economy,
  municipal budget/disruption, and waste chain act continuously in the shipped
  experience, not only in test assemblies.
- Wire the remaining observer panels (transportation, municipal services,
  buildings/districts, chronicle, laboratory) into app navigation with world-
  state hand-off.
- Grow the model only where the exclusions above hurt observability: grid-aware
  utilities, tax levers, or transit scheduling would each be new mechanics
  earning their own milestone, not fixes.
