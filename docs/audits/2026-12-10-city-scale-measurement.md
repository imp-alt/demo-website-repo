# M4.6 city-scale measurement note (2026-12-10)

Measured, not fabricated: every number below comes from a real run in the
development sandbox on 2026-12-10. Where an environment could not produce a
meaningful number, that is stated instead of estimated.

## Environment

- Sandbox: Linux, Node v22.23.4, 2 CPU cores, no GPU; browser runs under
  Chromium with SwiftShader software rasterization (headless).
- Simulation measurements are headless (Vitest, node environment), so they
  carry no rendering cost at all.
- Source: `tests/sim/city-scale.test.ts` (acceptance gates) plus a temporary
  probe run used during tuning; default configuration throughout —
  seed 20260101, population 120, fixed tick dt = 0.1 s.

## City assembled by the default configuration

- 35 buildings across 11 kinds (12 houses, 3 restaurants, 3 offices,
  2 groceries, 2 schools, 4 factories, 4 recreation, 2 warehouses,
  1 medical, 1 waste, 1 transit), 6 road-grid corridors.
- 120 citizens spawned, all housed: residential capacity 144 ≥ 120, every
  citizen has a home building. Capacity follows from the formula
  `max(4, ceil(population × 1.2 / houseCount))`, so it never caps below 100
  for any seed; seeds 11, 22, and 2026 were checked the same way.

## Sim-core cost (the real-time gate)

- 0.285 ms per tick for the whole city of 120 citizens
  (`[city-scale]` log line from `tests/sim/city-scale.test.ts`, V8/Node 22,
  2 cores, idle machine).
- A 10 Hz tick budget grants 100 ms per tick: roughly **350× headroom**.
- 600 simulated seconds ran in 1.7 s wall clock — about 350× real-time
  speed for the simulation alone.
- The acceptance test enforces a deliberately generous bound (< 30 s wall
  clock for 600 simulated seconds, i.e. > 20× real-time) so slow CI
  hardware cannot flake it; the measured figure above is what this machine
  actually produced.

## Genuine behaviour over 1200 simulated seconds (one default-seed day+)

- 305 utility-AI decisions spanning 7 activity types (leisure 132,
  socialize 94, work 20, drink 30, eat 13, sleep 10, hygiene 6).
- 110 building stays completed; occupancy history consistent — zero leaked
  open records (open records == citizens currently inside, at every check).
- 119 of 120 citizens ended more than 2 world units from their spawn point:
  the population really walks the graph. Walk durations measured during
  tuning: median ≈ 42 s, mean ≈ 50 s per trip.
- Needs accumulate to full urgency (peak observed 1.00) and stays relieve
  them: 172 relief events across 69 citizen-need pairs within the window.
- Money stayed in 114–189 (start 150): stay costs are offset by work wages;
  no runaway drift or bankruptcy cascade.
- Determinism: two same-seed runs after 600 simulated seconds produce
  deep-equal state (positions, needs, money, phases, stats, occupancy
  history) — asserted in `tests/sim/city-scale.test.ts`.

## Rendering observation (environment-limited)

- Headless Chromium (SwiftShader software GL, 2 cores) rendered the full
  scene without a single console or page error over 10+ seconds of runtime;
  screenshots show the generated roads, all building meshes, street
  furniture, vegetation, vehicles on the road grid, and capsule citizens
  moving between buildings (occupants hidden while inside).
- Frame rate under software rasterization was ~2.5 fps at 1600×900. That
  number measures the sandbox's lack of a GPU, not the scene's cost on real
  hardware, and is reported here only as an environment limitation.
  Real-desktop frame rate therefore remains unverified in this environment;
  the sim core's 350× budget headroom is the measured part of the
  real-time claim. Crowd meshes deliberately cast no shadows, and heavier
  instancing/LOD belongs to M4.7.

## Tuning performed inside this card's scope

- Pedestrian walk speed raised to 3 u/s for city-scale trips (the global
  1.5 u/s was tuned for the reference slice and made cross-district walks
  dominate the day).
- Terminal travel failures (bounded recovery exhausted) now cool down
  15–30 s before a citizen retries, instead of re-deciding instantly; normal
  decision cooldowns remain 2–6 s.
- Occupancy leak found and fixed during integration: a traveler whose
  destination closed mid-walk released its travel record but kept its old
  destination id, leaking an open occupancy record; arrival now syncs the
  runtime state to the building actually entered.
- No pathfinding or graph changes were needed: `findNearestNode` and the A*
  adjacency did not bottleneck at 120 citizens (0.285 ms/tick total).
