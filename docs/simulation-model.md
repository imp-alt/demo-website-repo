# Simulation Model

This document describes how the city simulation behaves: its clock, what makes
it deterministic, how citizens need and choose, and how the economy, municipal
services, waste chain, traffic, transit, and vehicles interact with them. It
describes behaviour that exists in `src/sim/`; where a module states an
exclusion, that exclusion is repeated here. The per-directory boundaries of each
piece are owned by the subsystem table in [architecture.md](architecture.md),
which this document links to rather than restates.

## Two assembled loops

The simulation contains two complete assemblies, both deterministic from a
seed:

- **The shared live world** (`src/sim/live-world.ts`, `createLiveWorld`) is the
  assembly every shipped view runs over. It combines the seeded scale city, the
  journey-stepping `PopulationSim`, a fixed-tick clock, and the traffic,
  vehicle, transit, waste-storage, cleanliness, and utility systems behind one
  headless full-tick step (`stepTick`). Its interface is documented in
  [shared-interfaces.md](shared-interfaces.md).
- **The full city loop** (`src/sim/city/city-simulation.ts`, `CitySimulation`)
  assembles a generated city and runs the deeper needs → decision → activity
  loop described below. It owns its tick semantics through `update(dt)` and is
  exercised by the unit and integration suites under `tests/sim` and
  `tests/integration`; the views do not mount it directly.

Both consume the same subsystem modules, so the model described in the
following sections applies whichever assembly drives it.

## Clock and ticks

`src/sim/clock` provides `FixedTickClock`: it accumulates real elapsed time and
fires discrete ticks at a configured rate, supports pause / resume / step for
deterministic stepping, and carries a monotonically increasing tick counter,
which makes every run reproducible given the same sequence of update calls.

The live world builds its clock at **2 ticks per second** (`TICK_RATE_HZ = 2`
in `src/sim/live-world.ts`), and every tick advances simulated time by
`LIVE_TICK_SECONDS = 0.5 s`, so one simulated second elapses per real second
at 1× speed. A simulated day spans `SIM_DAY_SECONDS = 240` simulated seconds
and plays out in four real minutes (`REAL_SECONDS_PER_SIM_DAY`), keeping a
citizen's full daily life cycle observable in one sitting. Generated-city
journeys walk at `CITY_WALK_SPEED = 10` world units per simulated second, so
a median home→work trip lasts tens of simulated seconds — a small fraction of
the day instead of spanning it. Ticks fire only
while the consuming view advances the clock; a paused clock steps nothing, and
single-step drives exactly one tick. Speed controls scale the frame time fed to
the clock from `src/ui/controls`, which gates but never owns simulation state.

## Determinism and seeding

Everything derives from the seed. World generation, population placement,
citizen decisions, and decision scheduling take their randomness from seeded
streams — `createRng(seed, purpose)` in `src/world/generation/rng.ts` mints a
per-purpose generator, and the cadence scheduler and decision layer share an
FNV-1a-style 32-bit hash — with no wall-clock or `Math.random` input anywhere
in the sim path. Two simulations built from the same options evolve identically,
and the M7.3 audit records that liveness counts reproduce across machines; only
wall-clock timings depend on hardware
(see [audits/m7-3-performance-verification.md](audits/m7-3-performance-verification.md)).

Defaults: `DEFAULT_SCALE_SEED = 424242` and `DEFAULT_SCALE_POPULATION = 1000`
(`src/sim/population.ts`), which is the §15 scale target the app boots into;
URL parameters can override both (see
[persistence-format.md](persistence-format.md) and
[shared-interfaces.md](shared-interfaces.md)).

## Citizens

`createCitizen` (`src/sim/citizen.ts`) creates the frozen entity every system
reads: identity (id, name, age, appearance seed), position, needs, money,
current activity, home and work building ids, and an optional personality. The
`Citizen` and `Building` interfaces are readonly for consumers — mutation lives
in dedicated trackers (`OccupancyTracker` in `src/sim/occupancy.ts`, movement
helpers in `src/sim/movement.ts`), never in the entities themselves.

When the live world spawns its population, every resident receives a
personality — sociability, industriousness, adventurousness, each 0–1 — drawn
deterministically from a dedicated `"personality"` RNG substream so the spawn
streams stay untouched. The traits shape daily routines (below): industriousness
raises work-plan adherence, adventurousness tilts errands toward novel civic
venues, sociability tilts evenings toward socializing.

### Needs

`src/sim/needs` tracks seven needs — hunger, thirst, energy, hygiene, comfort,
social, leisure — each a 0–1 value where 0 means fully satisfied and 1 means
maximum urgency. Needs start at 0 and rise at a per-need rate per simulated
second, clamped into configured bounds; the default rates are tuned so every
need reaches full urgency within roughly 10–40 simulated minutes. Accumulation
is pure: it returns new values and never mutates the input record.

A need held at or above the critical urgency level (`NEED_CRITICAL_URGENCY`) for
a full simulated day accumulates into `src/sim/needs/critical.ts`; relief resets
the streak. When the streak fires, the citizen journals a consequence
(`consequencesOf`), takes an immediate energy penalty
(`UNMET_NEED_ENERGY_PENALTY`), and its next decision is a forced relief trip for
that need, bypassing thresholds, dwell, and cooldown.

### Utility-AI decisions

`src/sim/decision` turns needs into choices. `decideActivity` scores the ten
activities in the catalog — eat, drink, sleep, hygiene, work, job-seek,
socialize, visit-friend, leisure, rest — against a citizen's current needs and
personality, picks the highest-scoring activity whose requirements the
candidate buildings satisfy, and returns a decision. Two details keep the
result both varied and stable:

- A seeded jitter (bounded ±0.25 score units, hashed from citizen seed, decision
  index, and activity id) keeps two citizens with identical needs from producing
  identical schedules, while staying well below a single strongly-urgent need's
  score so genuine need dominance still wins.
- Socializing gains a bonus per friend (0.15 each, capped at 0.45 total), drawn
  deterministically from friend count only — a large social circle cannot
  outscore a genuinely urgent need.

Within `CitySimulation`, a citizen cycles idle → walk to destination → stay for
the activity's duration while the stay relieves the catalog's needs → exit and
cool down before deciding again.

Landmarks are visit targets too. Monuments (four designs chosen per placement
seed), ferris wheels, and zoos are civic facilities with visitor capacity, so
they join the leisure, socialize, and rest candidate pools like parks — the
catalog hosts them through the coarse "civic" category with no new activity.
Ferris wheels and zoos additionally publish operating hours
(`src/buildings/venue-hours.ts`): 10:00–21:00 and 8:00–18:00, windows inside
the park districts' open bands. `CitySimulation` treats a venue outside its
hours as closed in the same `closedBuildingIds` list district hours use, so
citizens pick elsewhere — or stay put — until the gates reopen. Generation
guarantees every city and town at least one monument — a village keeps its
cottages-plus-fields contract — and the existing overlap and uniqueness
rules place landmarks without touching other buildings.

The live population additionally follows a daily-rhythm schedule
(`src/sim/decision/schedule.ts`): the hour of day maps to a phase — sleep (small
hours), commute and work bands, midday errands, evening leisure, homebound — and
the phase modulates planning by personality (work adherence, novelty-seeking,
social tilting). A scheduled plan yields to need-driven decisions according to an
urgency floor: the standard decision threshold during out-and-about phases, a
higher pressing-need level during planned commutes, shifts, and homecomings, and
only a critical need breaks into the night's rest — so chronic mild urgency can
never strand the daily rhythm in permanent need-chasing.

### Activities, journeys, and occupancy

The concrete activities live in `src/sim/activities` (eat with a reservation
ledger and per-citizen food pantry, work, sleep, shop, leisure, cleanup,
travel, and building entry); arrival near a destination is measured against a
small threshold because movement snaps to graph nodes.

The live world instead steps `PopulationSim` (`src/sim/population.ts`), the
journey loop: each idle citizen, once its dwell has elapsed and its decision is
due, rolls a journey kind — biased toward home and work, otherwise an errand
targeted at a nearby building entrance found through the spatial grid — paths
from the nearest navigation node to the target's entry node, and walks the path
at the walk speed its assembly configured (the live world passes
`CITY_WALK_SPEED`). When the stepper is given the current hour of day, the
journey roll instead follows the daily-rhythm schedule: workers commute on the
morning bands, midday runs meals and errands, evenings drift home through
leisure, and the small hours stay home asleep; without an hour, citizens fall
back to the plain home/work/errand bias. Arrivals are recorded, dwell resets
randomly, and the citizen decides again.

Both journals are bounded and read-only to consumers: `journeysOf` (committed
journeys: tick, time, kind, destination) and `arrivalsOf` (observed arrivals)
keep at most 16 entries per citizen by default, and `intentOf` reports what the
citizen is doing right now. These are the observability seams the Citizen
Observatory and inspection panels read; they alter nothing.

Building occupancy is tracked separately by `OccupancyTracker`: at most one open
record per citizen, entering while already inside ignored, exiting without an
open record a no-op.

## Adaptive update cadence

Two cooperating pieces spread work across ticks without dropping simulated
time:

- `CadenceScheduler` (`src/sim/perf/scheduler.ts`) gives each (entity, system)
  pair a phase in `[0, interval)` derived from a hash of salt, system, and
  entity id; the pair is due when `(tick − phase) % interval === 0`. Decisions
  stagger across ticks instead of replanning the whole population at once, and
  batches emit in registration order, so identical configuration always
  produces identical schedules.
- `AdaptiveUpdatePolicy` (`src/sim/adaptive`) maps caller-fed camera→citizen
  distances to three bands (default edges at 50 and 150 world units) with
  per-band tick intervals (default `[1, 2, 4]`) and deterministic staggered
  phases. Distant citizens update less often; their skipped seconds bank and
  flush together on due ticks, so slowing never silently drops simulated time.
  A failed decision latches (`missedDecision`) so a gated agent cannot strand
  until the band and schedule happen to coincide. The policy owns the cadence,
  never the focus point or the clock — the live world feeds camera distances
  every five ticks.

`SpatialGrid` (`src/sim/perf/grid.ts`) backs neighbourhood queries such as
errand targeting: a uniform XZ hash grid whose query results come back sorted
by key, so the same inputs always emit the same ids regardless of insertion
history.

## Economy

The economy subsystems are library-level modules with their own step APIs
(`src/sim/economy/*`, wired in tests and consumed read-only by the observer
views):

- **Production** (`economy/production`): factories produce the four known
  resources (food, water, electricity, waste) into capacity-limited storage;
  deposits that overflow are refused and lost, never retried.
- **Finance** (`economy/finance`): employer-to-citizen income transfers in
  integer cents.
- **Purchase** (`economy/purchase`): retail purchases move money and stock
  atomically, price from citizen to business.
- **Business finances** (`economy/business`): cumulative sales revenue,
  operating costs accrued over simulated time, and a profitability state that
  can fail.
- **Shortage** (`economy/shortage`): ingredient stock per business and the
  service-availability gate the eat activity consumes — a business without
  ingredients stops serving.
- **Employment** (`economy/employment`): businesses post vacancies; unemployed
  citizens seek work and fill the oldest vacancy, with per-business and
  per-citizen state inspectable.
- **Logistics** (`src/sim/logistics`): delivery routes replenish business stock,
  and shortages propagate to dependent businesses.
- **Inter-settlement trade** (`src/sim/trade`): every settlement holds a market
  per tradable good — stock, demand and production rates, and a price that
  responds to both. Selling into a settlement raises its stock and lowers its
  price; buying out its stock raises scarcity and the price. Candidate routes
  exist only where a linked pair shows surplus against need with a strictly
  positive expected margin (units sold at the destination price minus units
  bought at the origin price minus haul cost over the link distance), so no
  merchant ever runs a loss-making route. Merchant trucks drive real round
  trips on the road network through the shared vehicle system under the
  `merchant` purpose, and completed sales land in a bounded trade log mirrored
  into the M3.16 economic event recorder (`trade-completed`).

Recorded economic events — purchases and income payments with their cause
context — are stored as typed events in `src/sim/events/economic`, inspectable
and capped in memory. The typed event/command bus itself
(`src/sim/events/event-bus.ts`, `command-bus.ts`) is a generic dispatch seam
with middleware support; downstream extensions extend the discriminated unions
in `src/sim/events/types.ts`.

## Municipal services

- **Utilities** (`sim/municipal/utilities`): electricity and water with supply
  capacity per utility, outages that zero it, per-building consumption with
  visible unmet demand, derived availability, and an operational gate. This is
  a capacity model, not a power-grid simulation — there is no grid topology.
  In the live world every building registers kind-based consumption rates and
  supply is sized at 1.5× total demand so the grid starts operational.
- **Budget** (`sim/municipal/budget`): tax and fee income, service spending
  accrued over simulated time, and disruptions that cut service funding until
  restored, with read-only snapshots. Income accrues from existing fees; there
  is no tax-policy model.
- **Disruption** (`sim/municipal/disruption`): named services registered by
  kind; disrupt/restore apply real levers — waste collection suspends,
  utilities lose supply — so consequences propagate city-wide until
  restoration.

## Waste chain and cleanliness

- **Generation** (`sim/waste/generation`): citizen and business waste, driven
  by activities, accumulates in capacity-limited building storage and public
  bins; overflow is visibly refused. Generation does not collect — that is a
  separate subsystem.
- **Storage** (`sim/waste/storage`): public bins and per-building containers,
  typed and capacity-limited, with inspectable read-only snapshots and bounded
  withdrawal by collection.
- **Collection** (`sim/waste/collection`): collection routes and trucks withdraw
  waste from the storage and bins that hold it and deliver it to processing
  facilities, whose buffers processing drains by bounded withdrawal; excess
  stays visible aboard the truck, and a municipal disruption halting the fleet
  suspends collection.
- **Processing** (`sim/waste/processing`): facilities consume delivered waste
  at a per-facility rate; capacity is enforced at intake and overflow stays
  visible aboard the truck.
- **Cleanliness** (`sim/environment/cleanliness`): per-district cleanliness
  drops while the district's containers hold garbage and recovers once
  collection withdraws it; a citywide metric and snapshots are inspectable.

In the live world, one storage container (capacity 40) is registered per
generated placement and cleanliness groups them by district; the waste ledger
modules above are stepped through their own APIs elsewhere.

## Vehicles, traffic, transit, and rail

- **Vehicles** (`sim/vehicles`): purposeful vehicles (delivery, waste, transit)
  drive road edges toward destinations with tick-boundary positions plus
  render-side interpolation between them; travel slows on congested segments
  when a traffic source is connected. The live world registers two endpoint
  shuttles (`vehicle-delivery`, `vehicle-waste`) at 30 world units per
  simulated second that turn around at the far endpoint on arrival, so they
  never sit still.
- **Traffic** (`sim/traffic`): per-segment congestion rises with vehicle load,
  bounded below gridlock; rush-hour windows add commuter demand around the work
  day; speed factors have a minimum floor so travel always progresses. The live
  world feeds the current hour of day each tick so demand tracks the day/night
  cycle. Read-only per-segment and citywide snapshots expose the state.
- **Transit** (`sim/transit`): stops derived from generated transport
  facilities, buses looping routes on the road network, and citizens choosing
  transit when both stops share a route and riding to alight; read-only
  snapshots make routes, buses, and trips inspectable. Deep scheduling
  (timetables, headways) is excluded. The live world defines one "city" route
  between the first two transit placements with one 12-capacity bus, and skips
  transit entirely when a city grew without them.
- **Rail** (`sim/rail`): stations anchored at generated station placements,
  one line per inter-settlement link with legs bent around impassable terrain,
  and scheduled trains running each line back and forth off the road network.
  Departures follow a headway grid; every station service alights riders first,
  then boards waiting citizens up to capacity, and a full train skips boarding
  until space frees. Citizens choose rail only when one line serves both ends
  and the estimated trip beats the supplied alternative; refusals carry a
  visible reason. The live world anchors one line per settlement link whose
  two settlements both hold a station, with two trains per line at half-
  headway offsets, and leaves the system inert otherwise. Deep scheduling past
  the headway grid is excluded.

## The live-world tick

One `stepTick(tick, hourOfDay, cameraPosition)` call — the exact sequence the
app runs each frame — performs, in order:

1. refresh adaptive camera distances (every fifth tick),
2. step the population one fixed interval (`populationSim.step`),
3. feed the traffic system the hour of day,
4. advance vehicle movement and re-dispatch arrived shuttles to the opposite
   endpoint,
5. settle merchant arrivals (selling, turning home) and dispatch idle merchants
   onto profitable inter-settlement routes (`tradeSystem.advance`),
6. advance transit (buses move, riders board and alight),
7. advance the scheduled trains (headway departures, arrivals alighting and
   boarding up to capacity — `railSystem.advance`),
8. advance cleanliness and the utility network, whose state the overlays read.

The economy, production, employment, shortage, budget, disruption, and waste
generation/collection/processing modules are not part of this sequence; they
expose their own step APIs and are driven by test assemblies and, read-only, by
the observer views. Nothing in the live world requires a renderer: view inputs
arrive as step arguments, which keeps the assembly headless.
