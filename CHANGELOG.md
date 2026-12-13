# Changelog

All notable changes to this project are documented here.

The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Rivers now wind across the map like real ones: each world grows a river that
  starts in high ground, snakes downhill through a lowered valley with gently
  sloping floodplains, narrows upstream and widens downstream, and on many
  seeds is joined by a smaller side stream — replacing the old straight-line
  corridor.

- Citizens read as people at any zoom: low-poly humanoids with head, torso,
  arms, and legs in six age/silhouette archetypes with distinct builds and
  colour palettes. Walking citizens swing their limbs and bob with their
  stride; standing ones shift weight and glance around. Motion follows the
  simulation, so a paused city freezes mid-stride.
- Streets now read organic instead of grid-like: roads curve with large
  smooth bends between intersections, spacing varies across the map, and
  paths bow around terrain while bridges still form only where a river is
  actually crossed.

- Trains now run between settlements: every settlement grows a railway
  station, rail lines connect them with track routed around impassable
  terrain, and scheduled trains depart on a fixed headway at speeds above
  the road shuttles, carrying passengers who board and alight within each
  train's capacity.

- Merchant trucks now run between settlements: each settlement tracks its
  demand and stock for every good with prices that respond to scarcity,
  profit-gated routes dispatch trucks that load surplus at one end, sell where
  demand exceeds supply, and return home, and the City Chronicle lists the
  region's recent trades.

- Settlements now have landmarks: varied monuments, ferris wheels, and zoos
  rise across cities and towns and citizens visit them as leisure
  destinations. The ferris wheel and zoo keep operating hours inside their
  park district's opening times, staying shut overnight.

- Needs are now visible: the inspection panel renders all seven needs as
  live bars beside their percentages and shows a walking citizen's heading,
  while the Citizen Observatory dossier grows need bars and a plain-language
  why-reason, and its roster lists every resident's most unmet need and
  current activity, refreshed in place as the simulation runs.

- Citizens now walk on sidewalks: pedestrians route along the sidewalk
  network beside roads, cross streets only at designated crossings, and step
  onto the roadway only where no sidewalk route reaches.

- Citizens now live out varied daily routines shaped by personality and the
  clock: mornings turn work-bound, midday fills with meals and errands,
  evenings lean toward leisure before people drift home, and the small hours
  sleep. Adventurous residents seek out novel venues more often, and a need
  left critical for a full day costs the citizen measurable energy and drives
  them to seek relief.

- The world is now a region, not a single city: a dense Capital sits at the
  centre of a shared map beside the town of Elmwood and the village of
  Thornfield, each with its own districts sized to its tier, connected by
  roads, and linked by residents who commute daily to workplaces in another
  settlement.
- The live city now renders as a real 3D landscape: an elevation mesh colored
  by biome — green plains, darker woods, rocky hills — a translucent river
  sheet catching the light, and thousands of instanced trees and rocks
  scattered deterministically across the countryside, with roads, buildings,
  citizens, and vehicles resting on the terrain instead of a flat plane.

- City roads now read as a real network: a dense highway-and-arterial core
  thins into residential streets outward and dirt roads at the rural edge,
  sidewalks line the streets, every river crossing carries a bridge, and
  generated roads follow the terrain's elevation.
- Worlds can now grow terrain: a seeded world generates rolling hills,
  open plains, woods, and a river carved continuously across the map, with
  every cell reporting its elevation and whether it may be built on or
  walked across. Flatland worlds remain available — a definition without
  terrain, or asking for "flatlands", keeps generating the classic flat
  square-grid city.

- Residents of the live city now feel time pass: hunger, thirst, energy,
  hygiene, comfort, social, and leisure rise for every citizen as the
  simulation runs, and once a need turns urgent the citizen sets out for a
  restaurant, shop, home, or civic venue that relieves it — meals genuinely
  quiet hunger instead of everyone reporting zero needs forever.

- Switching views keeps the running city: a persistent view switcher moves
  between Live City, the observatories, the scenario catalog, and the five
  observer panels in-page over one shared world, so residents, positions, and
  progress survive every switch. `?view=` links keep working; unknown ids open
  Live City.
- The city can be trusted end to end: a headless integration suite proves the
  interconnected scenarios hold together — citizens' needs drive real trips,
  wages and purchases move money and stock exactly once, waste is generated and
  collected or piled up when service fails, and saved worlds reload identically.

- Citizens visibly walk — facing their direction of travel, leaning into the
  step with a small distance-driven bob — and settle upright when they stop,
  while delivery shuttles, waste trucks, and buses turn to face where they
  drive. Every animation follows simulation state: pausing the sim or standing
  still freezes it, and reduced-motion settings keep citizens free of cyclic
  motion.

- Generated buildings show recognisable variety per kind: seeded rooftop
  plant — AC units, water tanks, antennas, solar arrays, vent domes,
  exhaust fans, dormers, and a civic cupola — projecting blade signage,
  flagpoles, floodlights, warning beacons, produce stands, storefront
  kiosks, and subtle facade tone shifts between neighbours. Streets gain
  district-aware storytelling props: sandwich boards and planters along
  commercial frontages, crates and oil drums around industrial yards,
  flower beds and mailboxes in residential neighbourhoods — so each
  area reads as its own place.

- The Live City view carries atmospheric depth: haze that follows the sky from
  warm afternoon light through dusk into a deep-blue night, ambient occlusion
  settling buildings onto the ground, and gentle post-processing that keeps
  the miniature-diorama look. On slower machines the effects step down with
  the adaptive detail level instead of costing frames.

- A demonstration mode at `?view=scenarios` lets anyone discover the living
  city in minutes: eight scenario cards — A Day in the Life, Rush Hour, Lunch
  Break, Supply Shortage, Garbage Crisis, Economic Circulation, Nightfall, and
  Population Stress Test — each sets up a genuine state of the live simulation
  and streams what the city actually did into a timestamped timeline.

- A Simulation Laboratory view turns the city into a test bench: configure a
  named experiment with a scenario hour and a tick budget and watch it run,
  with per-tick samples of congestion, cleanliness, and utility availability
  summarized as min/avg/max; control scenario time with pause, single-step,
  speed presets, rush-hour/off-peak jumps; toggle traffic-stress, utility,
  and cleanliness diagnostic overlays; and read bounded wall-clock tick-cost
  measurements — average, max, p95, and achieved rate against the configured
  clock.

- A City Chronicle view records how the city changes over time: a historical
  timeline of observed moments with population, cleanliness, congestion, and open
  outages; per-metric time-series trends with sparklines; notable incidents such
  as an outage going dark or restoring, sharp cleanliness drops, and congestion
  spikes; and the deltas between successive observations.

- A Municipal Services view shows how the city is serviced: every waste
  storage and public bin with what it holds, what overflowed, and where the
  collection shuttle is; electricity and water supply lines with availability,
  unmet demand, and outage history; per-district environmental cleanliness;
  and derived service coverage showing which districts' buildings both power
  and waste services reach.

- A Transportation Center view shows how the city moves: the navigation
  graph's nodes, edges, and drivable road segments; citywide traffic and
  congestion with the worst-hit segments highlighted; every delivery and
  waste shuttle's live route from its current position to its destination;
  and public transit — stops, the bus route between them, buses with riders
  aboard, and citizens' trips in progress.

- Opening `?view=economic` brings up the Economic Observatory over the same
  running city: four live panels — resource circulation (district waste loads,
  cleanliness, and electricity/water supply), employment (who works where, by
  district and workplace kind, with top employers), business performance
  (staffing and recent visitor traffic for every workplace), and supply chains
  (production, storage, and retail nodes plus the active delivery and waste
  shuttles). A link back preserves the running city.
- The Buildings and Districts view reads the whole city one section at a
  time: pick a building to inspect its kind, district, capacity, who is at
  its door, and what its storage holds; scan every district's day-partitioned
  operating schedule with the current band marked; and watch each
  neighbourhood's live activity, cleanliness, and resident presence change
  through the day.

- Toggleable simulation overlays let you see waste, traffic,
  cleanliness, economy, and utilities state on the city itself: markers
  over buildings, ribbons along roads, and tints across districts, each
  coloured from calm green to alert red as its system comes under stress.
  Overlays start hidden and appear only when you switch them on.

- Opening `?view=observatory` brings up the Citizen Observatory: pick any
  resident from the searchable roster and follow their life live — where they
  are heading right now on a top-down tracking map, the decisions behind each
  trip, the bonds they have formed with other residents, and a timeline of
  departures and arrivals. Live City stays the default view, and a link back
  preserves the running city.
- A world persistence panel lets you save the current city, load the saved
  one back, and reset to a fresh default city; population and seed inputs
  start a new world with any resident count or generation seed. The address
  bar always reflects the running session — seed, population, speed, pause,
  and camera view — so copying the link shares exactly what is on screen.

- Citizens and buildings can be clicked in the 3D city: the selected entity is
  marked with a highlight ring, and an inspection panel shows who they are,
  where they are, what they are doing, why, their needs, and their recent
  activity history. Clicking empty space or Close clears the selection.
- The city now has a camera suite: orbit, free-flight resting, street-level,
  and top-down views with smoothly eased transitions between them, plus
  citizen-following and vehicle-following cameras that stay anchored to the
  tracked entity as it moves through town.

- On-screen simulation controls let you pause or resume the city, pick a
  speed from half to quadruple time, step forward one tick at a time while
  paused, and jump to any hour of the day with a time slider and clock
  readout.
- The city adapts detail to distance and speed: citizens far from the camera
  update less frequently — their deferred time applies together when they are
  due again, so nothing freezes — and when the simulation runs fast enough
  for several steps to land between frames, only the final state is shown and
  the intermediate ones are skipped.

- The demo city now grows to about 1,000 simulated inhabitants across a few
  hundred generated buildings: residents walk real routes between home,
  work, and nearby errands, detail scales down automatically when frames run
  long so the view stays interactive, and `?perf=1` reveals a live FPS and
  detail-level readout.

- Repeated world entities share one geometry and material instead of each
  allocating their own, and the simulation ships an optimisation toolkit —
  instanced entity batches with slot pooling, frustum culling, distance-based
  LOD tiers, a spatial hash grid, and a deterministic staggered-cadence
  scheduler — so larger populations can render and update smoothly without
  changing behaviour.

- A generated city of 100+ inhabitants and dozens of buildings now runs in
  the browser: citizens accumulate needs, decide where to go, walk the road
  graph, occupy homes, shops, and workplaces, and head home again on a
  deterministic day/night cycle, with pedestrian and vehicle activity
  visible in the 3D scene.
- Cities are partitioned into recognizable neighborhoods — residential,
  commercial, industrial, park, and public districts — each growing as a
  coherent set of neighbouring blocks. Districts run distinct day/night
  activity schedules: shops shut overnight while homes stay open and factory
  shifts continue; parks and civic counters keep their own hours. Closed
  districts remove their buildings from citizens' choices until they reopen,
  and every district's kind, bounds, and buildings can be inspected.

- A numeric seed generates a deterministic city layout from a JSON world
  definition: the same seed always rebuilds the same roads, districts, and
  building placements, while different seeds produce different cities.

- Vehicles travel the streets toward delivery, waste, and transit
  destinations: they move along the road network at their own speed,
  and their rendered position blends smoothly between simulation ticks
  instead of snapping from place to place.

- Streets congest with traffic and slow vehicles down: each road segment
  carries a congestion level that rises as more vehicles crowd onto it,
  and commuting hours bring noticeably heavier traffic than midday — the
  same trip takes longer during the rush hour, while even the worst
  jam keeps traffic crawling rather than frozen. Every segment's load,
  congestion, and speed factor, plus the citywide traffic level, can be
  inspected.

- Public transportation runs: buses circle fixed routes between the
  transport stops along the streets, and citizens choose transit when
  their origin and destination stops share a route — boarding, riding,
  and alighting happen automatically, and every route, bus, and trip can
  be inspected.
- Municipal services can be disrupted and restored: disabling waste
  collection freezes the trucks while garbage piles up and districts grow
  measurably dirtier, and cutting a utility leaves buildings
  non-operational until supply returns; restoring the service brings the
  city back.

- The city tracks a municipal budget: income collected as taxes and fees,
  spending on registered municipal services over simulated time, and a
  balance that shows a deficit rather than hiding it. A disruption leaves
  every service unfunded and stops its spending until funding is restored;
  the balance, each service's spending, and the disruption history can be
  inspected.

- Economic transactions can be inspected afterwards with why each
  occurred: every completed purchase and income payment is recorded as
  a typed event carrying its cause context — who was involved and what
  moved — in a bounded log that keeps only the most recent records.

- Buildings consume electricity and water as simulated time advances:
  a utility outage or a supply shortfall makes the affected buildings
  non-operational until supply covers their demand again, and each
  building's consumption, each utility's availability, and the outage
  history can be inspected.

- Districts and the city have an environmental cleanliness metric: a
  district's cleanliness drops as its bins and building storage
  accumulate garbage and rises once collection withdraws it, bounded at
  fully clean and filthy, and each district's and the city's cleanliness
  can be inspected.

- Businesses post job vacancies and unemployed citizens choose to seek
  work: a job-seek decision fills the oldest open vacancy, assigns the
  citizen a workplace, and each business's vacancies and each citizen's
  employment can be inspected.

- Processing facilities consume the waste collection delivers: a
  facility processes its buffer over time at its processing rate,
  freeing capacity as it processes, and a full facility keeps refusing
  unloadable waste — the excess stays visible aboard the truck until
  processing drains the buffer.
- Restaurants run out of ingredients and stop serving: a restaurant
  without ingredients never seats or feeds another citizen, and a hungry
  customer whose restaurant went short walks to an alternative restaurant
  that is still serving instead of going unfed — so meals are bounded by
  ingredients, and restocking is what resumes service.

- Public bins and per-building waste storage accumulate garbage: a bin
  or a building holds waste up to its capacity, overflow is counted and
  visible rather than silently lost, and each bin's and each building's
  accumulated garbage can be inspected.
- Waste collection trucks run collection routes: they take waste only
  from building storage and public bins that actually hold garbage,
  deliver it to processing facilities up to their capacity, and any
  excess stays visible aboard the truck instead of being silently lost.
- Citizens and businesses produce waste from their activities, and the
  waste accumulates in building waste storage and public bins: a
  container never holds more than its capacity, overflow is counted and
  visible rather than silently lost, and each source's generation and
  each container's contents can be inspected.
- Businesses run short and ask for deliveries: warehouses dispatch
  vehicles that travel delivery routes and replenish business stock on
  arrival, and a business that runs out passes the shortage on to the
  businesses that depend on it.

- Factories produce their typed resource into storage as simulated time
  advances, each unit produced exactly once; a storage never holds more
  than its capacity, and each factory's production and each storage's
  contents can be inspected.

- Businesses earn revenue from sales and pay operating costs that accrue
  over simulated time: a business whose costs exceed its revenue becomes
  unprofitable, and each business's revenue, costs, and profit can be
  inspected.

- Buying groceries moves the item's price from the citizen's money balance
  to the store and depletes the shelf as one atomic transaction, so money
  and stock always move together: a purchase the citizen cannot afford or
  the store cannot stock changes nothing.

- Each citizen keeps a bounded recent-activity log — a capped record of
  the activities they performed, newest first, oldest evicted at the cap
  — so what a citizen did recently can be inspected without memory
  growing without bound.

- Interrupted activities release their reservations and open occupancy
  records, and citizens re-decide cleanly: the next decision never
  re-targets the destination that closed, filled up, or proved
  unreachable, so no seat is leaked and no citizen is left stuck inside
  a building.
- Citizens pursue leisure — walks, park visits, socializing, visiting a
  friend, or resting — chosen by personality and need urgency, so each
  citizen's free time differs. Parks draw crowds by proximity and
  attractiveness: the nearer and more appealing park wins more visitors.

- Citizens with an assigned workplace follow a work day: they commute to
  the workplace at the start of scheduled work hours, occupy it while
  working, and walk home when the work day ends, so the workforce follows
  a daily rhythm tied to workplace assignment.

- Citizens earn income from a completed work day: their employer pays a
  wage that lands in their money balance in whole cents, so personal
  finances grow as the workforce works.

- Citizens walk to a chosen destination building and recover when it cannot
  be reached: a full, closed, or unreachable destination triggers a re-route
  or a switch to an alternate destination, with a bounded number of recovery
  attempts, so no citizen ever gets permanently stuck mid-journey.

- Hungry citizens eat: they walk to their home and eat from their pantry,
  or dine at a restaurant or cafe with a seat reserved for them (a full
  restaurant turns them away), and the meal relieves their hunger need.
- Citizens buy groceries: they walk to a grocery store, shelves deplete as
  items are purchased into the citizen's pantry, and a shopper who finds
  the store out of stock or full seeks an alternative store instead of
  going home empty-handed.
- Citizens sleep at home at night and wake in the morning: at night they
  walk to their assigned residence, rest there while their energy need
  restores, and leave at dawn with the energy restored, so the city's
  population follows a day/night rhythm tied to home assignment.

- Citizens form typed social bonds — acquaintances that deepen into
  friendships through interaction — and the bonds shape their choices:
  socializing with friends scores higher, and citizens can visit a friend
  at the friend's home. Every bond's pair, type, and strength is
  inspectable, and decisions name the friends behind a choice.
- Citizens choose their next activity from their accumulated needs:
  hunger, thirst, energy, hygiene, comfort, social, and leisure drive a
  utility-scored pick among eating, drinking, sleeping, washing, working,
  socializing, leisure, and rest, with personality traits biasing the
  choice and destinations drawn from the buildings that can host it.
  Every decision carries human-readable reasons and a full score ranking,
  so why an activity was chosen is inspectable, and per-citizen seeded
  variation keeps schedules from being identical across the population.
  Activity execution itself is not yet wired up.

- Citizens' needs now accumulate over simulated time: hunger, thirst,
  energy, hygiene, comfort, social, and leisure each rise at their own
  rate and stay within 0–1 bounds, so a citizen's urgency is readable and
  comparable across a run.

- The city runs on a day/night cycle: the sky shifts from day blue through
  warm dusk to deep night as the sun arcs across the scene. At night,
  building windows and streetlights glow warmly while the ambient light
  fades; transitions between day and night are smooth in both directions.

- Streets are lined with street furniture and vegetation: streetlights,
  benches, signs, bins, and fences along the verges, with trees and bushes
  near corners and intersections. Placements are deterministic per world
  seed, varied in kind and scale, and instanced or geometry-shared for
  performance in the warm palette, so streets read as lived-in rather
  than gray placeholders.

- Municipal service buildings (depot and utility office) with service
  capacity and south-entry/north-exit points; low-poly civic silhouettes
  — depot with pitched gable roof, vehicle-bay door and apron, roof
  vents; utility office with service counter, glazed service window,
  annex wing, and utility meter boxes — each with named functional props
  and seed-based procedural variation (size, prop counts, signage hue)
  so facilities are visually distinct. Service logic depth is excluded.

- Public transport facility (bus stop/station) building entity with
  waiting capacity, the routes it serves, and a timetable of route/time
  windows; low-poly open-shelter silhouette (raised platform slab, canopy
  on posts, low back panel, route signage band, benches, stop pole) with
  seed-based procedural variation (post spacing, bench count, signage
  hue) so facilities are visually distinct. Full public-transport
  simulation (vehicles, arrivals, boarding) is excluded.
- Waste collection facility building entity with processing capacity and
  south-entry/north-exit points; low-poly industrial-civic mesh (processing
  hall with vent/chimney stacks, storage bunkers, enclosed collection bay,
  signage band, windows) with seed-based procedural variation so facilities
  are visually distinct. Collection vehicles are excluded.
- Recreational facility building entity with visitor capacity and
  south-entry/north-exit points; low-poly public-silhouette mesh (wide
  low body, broad low-pitched gable roof with deep eaves overhanging all
  sides, tall glazed bays on the south face, veranda posts on an
  entrance platform, signage band) with seed-based procedural variation
  (size, roof pitch, post and bay count, signage hue) so facilities are
  visually distinct. Leisure-visit behaviour is excluded.
- Medical facility building entity with patient capacity and
  south-entry/north-exit points; low-poly civic mesh (box body, flat
  roof, medical red cross emblem, entrance canopy, door and platform,
  window rows) with seed-based procedural variation (size, emblem
  placement and color) so facilities are visually distinct. Exterior
  only; health-system behavior (treatment, patient flow) is excluded.
- School building entity with student capacity and a schedule of
  time-of-day activity slots; low-poly civic mesh (wide body, pitched
  gable roof, clock tower with pyramid cap, entrance platform, window
  rows, signage band) with seed-based procedural variation (size, tower
  cap, signage) so schools are visually distinct. Schedule-driven
  student activity arrives with a later milestone.
- Warehouse building entity with storage capacity, an inventory list,
  and south-entry/north-exit points; low-poly mesh (box body, flat roof,
  loading dock, storage silos, signage band, clerestory windows) with
  seed-based procedural variation (size, dock count, silo count, signage)
  so warehouses are visually distinct. Exterior only; inventory
  replenishment and delivery routes arrive with logistics.
- Virtual occupancy: citizens walk to a building's entry point, disappear
  inside while the building counts them as occupants, and re-emerge at the
  exit point when the activity ends. The citizen mesh is hidden while the
  citizen is inside and shown again outside.
- Factory / workshop building entity with worker capacity, a worker list,
  production output data (resource type + rate), and south-entry/north-exit
  points; low-poly mesh (box body, chimney stacks, industrial door,
  clerestory windows, signage band) with flat or sawtooth roof, and
  seed-based procedural variation (size, chimney count, roof style,
  signage) so factories are visually distinct. Exterior only; production
  logic arrives with resource production.
- Grocery store building entity with capacity, a customer list, static food
  and goods inventory, and south-entry/north-exit points; low-poly mesh
  (box body, flat roof, storefront awning, display windows, door, sign) and
  seed-based procedural variation (size, awning color, signage) so grocery
  stores are visually distinct.
- Commercial restaurant building entity with capacity, a customer list, menu
  items, and south-entry/north-exit points; low-poly mesh (box body, flat
  roof, awning, storefront windows, door, sign) and seed-based procedural
  variation (size, awning color, outdoor seating, signage) so restaurants
  are visually distinct.
- Office workplace building entity with capacity, a worker roster, job
  positions, entry/exit points, a multi-story low-poly mesh (window grid,
  flat roof with parapet, entrance door and signage band), and seed-based
  procedural variation so offices are visually distinct.
- Residential house building entity with capacity, occupants, entry/exit points,
  low-poly mesh (box + pyramid roof + windows), and seed-based procedural
  variation so houses are visually distinct.
- Pedestrian movement system: A* pathfinding with cached results, citizen
  walks at tunable speed along navigation graph edges (no teleporting), and
  renderer mesh synchronizes with simulation position each tick.
- Citizen entity with typed identity (stable ID, name, age, appearance seed),
  needs fields (hunger, thirst, energy, hygiene, comfort, social, leisure),
  and optional personality traits. Low-poly capsule mesh renders in the scene
  with deterministic seed-based appearance variation (color, height, accessory)
  so citizens are visually distinguishable.
- Road network geometry: roads, intersections, pavements, and pedestrian
  crossings rendered from the navigation graph. Road meshes (asphalt),
  intersection meshes, sidewalk pavements, and crossing stripes are generated
  as Three.js meshes and added to the scene. The `graphToRoadLayout` function
  converts the navigation graph into a structured road layout; `buildRoadNetwork`
  creates the meshes and integrates them into the scene.
- Base 3D scene foundation: ground plane with shadow-receiving surface, camera
  rig with orbit controls (mouse drag to rotate, scroll to zoom with smooth
  damping), lighting (ambient + hemisphere + directional), and PCF soft shadow
  maps. Buildings and citizens cast shadows onto the ground.
- Art direction, color palette, reusable materials, geometry conventions, and
  a reference low-poly house asset. Establishes the cohesive diorama aesthetic
  (SimCity meets Cities: Skylines, low-poly, warm palette) and the "no gray
  cubes" rule that all building/asset cards (M1.7–M1.19) must follow.
- Renderer integration contract and simulation inspection interface.
  The renderer reads immutable `WorldSnapshot` objects each tick and maps
  them to `RenderEntity` transforms; the inspection API exposes typed
  queries for citizen state, building state, and world state to UI views.
- Reference slice: one citizen walks between two buildings, with the renderer
  reflecting simulation state. The slice proves the scaffold contracts
  (types, clock, navigation, renderer) work together end-to-end. A headless
  test advances the simulation and asserts the citizen reaches the destination.
- Automated test harness with headless simulation tests, determinism
  verification, and a CI gate that runs `npm test` on every push/PR.
- Persistence format with versioned world snapshots, localStorage persistence,
  and URL-parameter state for shareable configuration/navigation. The schema
  supports round-trip save/load and provides a migration hook for future
  version bumps.
- Core entity type contracts and world coordinate system defined in
  `src/core/types/`. Interfaces for Citizen, Building, Resource, Money, Tick,
  and Position are exported from a single barrel. The world coordinate system
  (right-handed, Y-up, ground at y = 0) and building entry/exit conventions
  (entry on south face, exit on north face, both at ground level) are fixed
  by doc comments.
- Navigation graph data format with nodes, edges, and building entry/exit
  point conventions; graph is serializable to JSON.
- Simulation clock with fixed-tick cadence, pause/resume/step, and
  multi-frequency support (`src/sim/clock`). Typed event bus and command
  bus with middleware chain (`src/sim/events`). Headless harness proves
  deterministic tick advancement without a renderer.
- TypeScript + Vite + Three.js scaffold. The site is now built to a static
  bundle in `dist/` and deploys under the `/demo-website-repo/` subpath.
  A placeholder Three.js scene renders a rotating cube.

### Removed

- The emoji-orbit animation (`assets/js/main.js`) and the inline-SVG grove.

### Changed

- Roads, sidewalks, intersections, and crosswalk stripes now follow the terrain
  relief instead of sitting as flat lifted boxes: pavement surfaces tilt with
  the ground along their whole length, junctions stay connected on slopes,
  and bridges keep a clear deck spanning the river rather than dipping toward
  the water.

- The landscape now reads as terrain rather than a flat diorama: hills cast
  visible shadows and steep slopes shade darker from orbit distance, rivers
  fill their carved channels with depth-tinted water, and lakes sit as flat,
  distinct bodies ringed by dry shore.

- The world is much larger and more dramatic: the map spans 1200×1200 units
  instead of 560×560, hills rise up to 48 metres — clearly visible from the
  orbit camera — rivers carve visibly into the terrain as bands three times
  wider than before, and every world carries distinct lakes and ponds
  alongside its river.

- CI now runs `npm run build` before the checks, validates `dist/index.html`
  instead of the source `index.html`, and the Pages job uploads `dist/` instead
  of manually copying files.
- `README.md`, `CONTRIBUTING.md` and `AGENTS.md` rewritten to describe the new
  build-based architecture.
- The Live City management overlays — simulation controls, save/load panel,
  and the entity inspector — share one polished look: consistent typography
  and spacing, quieter surfaces that stay out of the city's way, clear hover,
  focus, and disabled states, and an inspector anchored top-left so selecting
  something no longer covers the save/load panel.
- Road traffic now reads by purpose at a glance: delivery vehicles are cab +
  cargo-box trucks, waste collectors carry a rear loading hopper, buses are
  elongated window-banded bodies with door indications, and merchant vehicles
  are tanker haulers; trains run as coupled multi-car consists instead of a
  single box.
- The Live City camera now frames the entire expanded region: the default view
  opens on the wider landscape, zooming out shows all three settlements at
  once, top-down covers the full map, and distant hills, rivers, and lakes stay
  readable through the haze instead of fading into it.

### Fixed

- Citizens, cars, buses, and trains now sit firmly on the landscape at all
  times: vehicles previously floated above the roads because terrain
  elevation was counted twice, and rail ballast hovered over dips and sank
  into rises between sparse samples. Every moving entity now rests exactly on
  the visible surface, banking and pitching with the gradient beneath it.

- Buildings now sit on the landscape instead of floating or sinking on
  slopes: each one grounds against its whole footprint and carries a visible
  foundation below grade into the hillside.

- Citizens now walk smoothly over hilly terrain: bodies follow the ground
  surface as they move instead of popping upward or floating above slopes
  when passing between street nodes, and their walking speed no longer
  changes with the steepness of the street.
- Citizens now live at an observable pace: a commute finishes inside one
  simulated day instead of dragging on for weeks, needs get relieved during
  a real life, and a full daily cycle — rush hour, work, errands, night —
  plays out in about four minutes at default speed, where previously the
  slow walk relative to time flow left everyone looking permanently idle
  or mid-commute.

- Building windows now sit flush in their wall plane on every facade
  instead of some panes sticking out sideways, and facade attachments —
  roofs, awnings, signage, doors, docks, silos, towers, emblems, canopies,
  vents, and chimneys — are solidly attached to the building volume at
  every seed variation, so buildings read as single cohesive structures.

- Citizens complete their trips: previously some walkers could slide off in
  a stale direction and wander beyond the edge of the generated city without
  ever arriving or giving up. Every traveler now stays on the map and either
  reaches its destination or ends the trip through bounded recovery.

- The leftover "Hello, world!" starter heading no longer renders over the
  3D city; the live scene and every view open clean, with no development
  placeholder text across the sky.

- Generated cities no longer stack buildings on top of each other or repeat
  one institution: every footprint lands clear of its neighbours inside its
  block, buildings face the street they line (instead of all facing one way),
  and a settlement keeps a single hospital rather than several duplicates at
  the same spot.

## [0.1.0]

### Added

- Initial static site: `index.html` with an inline stylesheet, a centred
  "Hello, world!" heading and a paragraph.

[Unreleased]: https://github.com/imp-alt/demo-website-repo/compare/HEAD...HEAD
[0.1.0]: https://github.com/imp-alt/demo-website-repo
