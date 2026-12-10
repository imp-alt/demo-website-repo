# Architecture

This document describes the running system and its boundaries.

## System overview

A static website built with TypeScript, Vite, and Three.js. The site renders a
3D city simulation in the browser. There is no server-side component; all logic
runs client-side.

## Subsystems

| Path                              | Boundary                                                                                                                                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/types`                  | Core entity contracts: Position, Citizen, Building, Resource, Money, Tick                                                                                                                                                                                                                         |
| `src/nav`                         | Navigation graph format, builder, and serialization                                                                                                                                                                                                                                               |
| `src/world/generation`            | Seeded world generation: deterministic RNG plus JSON-driven city definitions producing a reproducible layout — road grid, districts, building placements — convertible to a validated navigation graph                                                                                            |
| `src/world/districts`             | Neighbourhood kinds (residential, commercial, industrial, park, public) with distinct day/night activity schedules, seeded contiguous block partitioning, and open/closed queries consumed by generation and citizen decisions                                                                    |
| `src/persist`                     | Save/load schema, versioning, localStorage persistence, URL state                                                                                                                                                                                                                                 |
| `src/sim`                         | Simulation clock, tick loop, needs accumulation, citizen decision-making (utility AI), sleep/wake activity at home, event/command bus (future)                                                                                                                                                    |
| `src/sim/history`                 | Bounded per-citizen recent-activity log: what each citizen did, inspectable, capped in memory                                                                                                                                                                                                     |
| `src/sim/events/economic`         | Economic event recording: purchases and income payments stored as typed events with their cause context, inspectable, capped in memory                                                                                                                                                            |
| `src/sim/economy/finance`         | Personal finances: employer-to-citizen income transfers in integer cents                                                                                                                                                                                                                          |
| `src/sim/economy/purchase`        | Retail purchases: atomic money-and-stock transactions moving a price from citizen to business                                                                                                                                                                                                     |
| `src/sim/economy/business`        | Business finances: cumulative sales revenue, operating costs accrued over simulated time, and a profitability state that can fail                                                                                                                                                                 |
| `src/sim/economy/shortage`        | Ingredient stock per business and the service-availability gate consumed by the eat activity: a business without ingredients stops serving                                                                                                                                                        |
| `src/sim/economy/employment`      | Employment vacancies: businesses post open positions; unemployed citizens seek work and fill the oldest vacancy, with per-business and per-citizen state inspectable                                                                                                                              |
| `src/sim/logistics`               | Delivery routes and vehicles: stock replenishment for businesses and shortages propagating to dependent businesses                                                                                                                                                                                |
| `src/sim/municipal/utilities`     | Electricity and water: supply capacity per utility, outages that zero it, per-building consumption with visible unmet demand, derived availability, and an operational gate; no grid sim                                                                                                          |
| `src/sim/municipal/budget`        | City finances: tax and fee income, service spending accrued over simulated time, and disruptions that cut service funding until restored, with read-only snapshots; no tax policy                                                                                                                 |
| `src/sim/municipal/disruption`    | Municipal service disruption: named services registered by kind, disrupt/restore applying real levers — waste collection suspends, utilities lose supply — so consequences propagate city-wide until restoration                                                                                  |
| `src/sim/waste/generation`        | Activity-driven waste generation: citizen and business waste accumulates in capacity-limited building storage and public bins, overflow visibly refused; collection excluded                                                                                                                      |
| `src/sim/waste/storage`           | Public bins and per-building waste storage: typed, capacity-limited garbage accumulation, inspectable read-only snapshots, bounded withdrawal by collection                                                                                                                                       |
| `src/sim/waste/collection`        | Collection routes and trucks: withdraw waste from the building storage and bins that hold it, deliver it to processing facilities, whose buffers processing drains by bounded withdrawal; excess stays visible aboard the truck; suspendable while a municipal service disruption halts the fleet |
| `src/sim/waste/processing`        | Processing facilities consume the waste collection delivers at a per-facility rate; capacity is enforced at intake and overflow stays visible aboard the truck                                                                                                                                    |
| `src/sim/environment/cleanliness` | Per-district environmental cleanliness: drops while the district's waste containers hold garbage, recovers once collection withdraws it; city metric and snapshots inspectable, no visual overlay                                                                                                 |
| `src/sim/vehicles`                | Road-network vehicle movement: purposeful vehicles (delivery, waste, transit) drive road edges toward destinations, with tick-boundary positions plus render-side interpolation between them; travel slows on congested segments when a traffic source is connected                               |
| `src/sim/transit`                 | Public transport: stops derived from the M1.17 transport facilities, buses looping their routes on the road network, and citizens choosing transit when both stops share a route and riding to alight; read-only snapshots make routes, buses, and trips inspectable; deep scheduling excluded    |
| `src/sim/traffic`                 | Per-segment traffic congestion: density-driven congestion rising with vehicle load and bounded below gridlock, rush-hour windows adding commuter demand around the work day, speed factors with a minimum floor so travel progresses, and read-only per-segment/citywide snapshots                |
| `src/render/daynight`             | Time-of-day model and lighting/emissive transitions; owns nothing else                                                                                                                                                                                                                            |
| `src/main.ts`                     | Three.js scene entry point and renderer integration                                                                                                                                                                                                                                               |

## Boundaries

- **Core types** are pure data contracts with no runtime dependencies.
- **Nav** depends on core types for Position; it owns graph construction and
  serialization.
- **Persist** depends on core types and nav types for snapshot shape; it owns
  the serialization format, versioning strategy, and URL parameter encoding.
- **Sim** (future) depends on core types and nav; it owns the tick loop and
  event dispatch.
- **Renderer** (main.ts) depends on all subsystems for scene construction.

## Build and deploy

Vite builds `src/` to `dist/`. GitHub Pages serves the bundle under the
`/demo-website-repo/` subpath.
