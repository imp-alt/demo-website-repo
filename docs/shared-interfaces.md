# Shared Interfaces

This document describes the seams that different subsystems and code share: the
headless live-world surface every view steps, the read-only snapshot seams
consumers observe state through, and the URL-state parameters that make a world
reproducible from an address. It names the contracts without duplicating the
detailed specs that own them — [nav-graph-format.md](nav-graph-format.md),
[persistence-format.md](persistence-format.md), and
[renderer-contract.md](renderer-contract.md) — and the per-module boundaries in
[architecture.md](architecture.md).

## The live world

`createLiveWorld({ seed, population })` in `src/sim/live-world.ts` assembles
one deterministic city — layout, navigation graph, building and citizen
entities, resident population, clock, and the traffic/vehicle/trade/transit/rail
systems —
and returns the `LiveWorld` interface. It is the single simulation source of
truth for every view; `src/main.ts` builds one instance and mounts one view
over it per page load.

The contract has three parts:

- **Headless.** The assembly imports no three.js and touches no DOM. View-
  specific inputs the tick needs — hour of day and camera position — arrive as
  `stepTick(tick, hourOfDay, cameraPosition)` arguments, so the world never
  depends on renderer state.
- **One step, ordered.** `stepTick` runs the full tick sequence (adaptive
  distance refresh, population stepping, traffic hour feed, vehicle advance with
  arrival turnaround, merchant settlement and dispatch, transit advance, rail
  advance, then cleanliness and utilities) exactly
  once; the order is part of the contract because subsystems read each other's
  output within a tick. See
  [simulation-model.md](simulation-model.md#the-live-world-tick).
- **Frame-time accounting is external.** `recordFrameTime(scaledSeconds)` lets
  the control layer bank already-scaled frame time; the world exposes
  `secondsSinceTick` for render-side interpolation but never advances itself —
  ticks fire only while a consuming view advances the clock.

What the world exposes to consumers, all read-only:

| Member                            | What it is                                                          |
| --------------------------------- | ------------------------------------------------------------------- |
| `scaleWorld`                      | Seeded scale city: layout, nav graph, building and citizen entities |
| `populationSim`                   | Journey-stepping population (`PopulationSim`)                       |
| `clock`                           | `FixedTickClock`; callers register `stepTick` on it                 |
| `vehicleSystem`                   | Delivery/waste shuttles on the road network                         |
| `tradeSystem`                     | Inter-settlement markets, merchant dispatch, and the trade log      |
| `transitSystem`                   | Buses, routes, stops, and citizen trips                             |
| `railSystem`                      | Stations, lines, scheduled trains, and citizen rail rides           |
| `trafficSystem`                   | Per-segment congestion                                              |
| `wasteStorageSystem`              | Per-building waste containers registered for the city               |
| `cleanlinessSystem`               | Per-district cleanliness driven by storage state                    |
| `utilityNetwork`                  | Electricity/water supply across registered buildings                |
| `tickSeconds`, `secondsSinceTick` | Tick interval and render-interpolation accumulator                  |

## Read-only observation seams

No consumer mutates simulation state; views, overlays, panels, scenarios, and
tests reach state exclusively through these additive observability surfaces:

- **Journals and intents** — `PopulationSim.journeysOf`, `arrivalsOf`, and
  `intentOf` return bounded copies of committed journeys, observed arrivals, and
  the current intent. Recorded beside the walking behavior, never altering it;
  consumed by the Citizen Observatory and inspection.
- **System snapshots** — traffic (per-segment/citywide), transit (routes, buses,
  trips), waste storage, cleanliness, utilities, and business/employment state
  are exposed as read-only snapshots that the render overlays, observer views,
  and Simulation Laboratory sample each tick. The overlays own no simulation
  state and start hidden.
- **Inspection shapes** — `src/ui/inspection` maps live sim entities into the
  shared state shapes defined in `src/inspect`, so the contextual panel reads
  who/where/what/why/needs/history without touching sim internals. Inventory
  and schedule fields stay empty where no live subsystem tracks them.
- **Scenario runner** — `src/scenarios/runner.ts` drives the same shared world
  through configured scenario runs; figures come from genuine simulation state,
  never prerecorded data.
- **Event journals** — economic events (`src/sim/events/economic`) and the
  bounded per-citizen activity log (`src/sim/history`) record what happened and
  why, inspectable and capped in memory.

The consistency guarantees between simulation truth and rendered frames —
including the coalescing of tick bursts in `src/render/adaptive` — are owned by
[renderer-contract.md](renderer-contract.md); the movement/navigation data the
seams carry is specified in [nav-graph-format.md](nav-graph-format.md).

## Persistence and URL state

Save/load uses the schema and localStorage conventions owned by
[persistence-format.md](persistence-format.md). The URL-state layer
(`src/persist/urlstate.ts`, parsed by `parseURL`) accepts:

| Parameter      | Meaning                               | Malformed handling |
| -------------- | ------------------------------------- | ------------------ |
| `seed`         | World generation seed                 | ignored → default  |
| `population`   | Resident count                        | ignored → default  |
| `speed`        | Simulation speed factor               | ignored            |
| `paused`       | Start paused (`1`/`0`/`true`/`false`) | ignored            |
| `cx`,`cy`,`cz` | Camera position                       | incomplete → null  |
| `tx`,`ty`,`tz` | Camera target                         | incomplete → null  |

Each field parses independently: a missing or malformed parameter yields
`null` for that field only, and the app falls back to its default
(`DEFAULT_SCALE_SEED`, `DEFAULT_SCALE_POPULATION`, bounds-checked against the
persistence UI's min/max). Two further query parameters are routed outside
`urlstate.ts`: `view` selects the mounted view in `src/main.ts` (no value = Live
City, plus `observatory`, `economic`, `scenarios`), and `perf=1` opts into the
read-only performance readout in the Live City view.

`writeURL` keeps the address bar shareable via `history.replaceState` and no-ops
when the history API is unavailable; `encodeURL` omits null values.
