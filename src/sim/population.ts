import type { Building, Citizen, Position } from "../core/types/index.js";
import type { NavGraph, NavNode } from "../nav/types.js";
import { findNearestNode, findPath } from "../nav/pathfinding.js";
import { generateCity, toNavGraph } from "../world/generation/generate.js";
import { createRng, type Rng } from "../world/generation/rng.js";
import { buildSettlementLinks } from "../world/settlements/links.js";
import type {
  GeneratedCity,
  WorldDefinition,
} from "../world/generation/types.js";
import type { GeneratedSettlement } from "../world/settlements/types.js";
import { createBuilding } from "./buildings.js";
import { createCitizen } from "./citizen.js";
import type { CitizenNeeds, CitizenPersonality } from "./citizen-types.js";
import { decideActivity, getActivity } from "./decision/index.js";
import type { ActivityId, DecisionContext } from "./decision/types.js";
import { WALK_SPEED } from "./movement-types.js";
import { accumulateNeeds, DEFAULT_NEED_CONFIG } from "./needs/index.js";
import type { NeedKey } from "./needs/types.js";
import { CadenceScheduler } from "./perf/scheduler.js";
import { SpatialGrid } from "./perf/grid.js";

/** Seed used when the caller does not supply one, keeping the demo stable. */
export const DEFAULT_SCALE_SEED = 424242;

/** Resident count used when the caller does not supply one. */
export const DEFAULT_SCALE_POPULATION = 1000;

/** Journal entries kept per citizen when no limit is configured. */
const DEFAULT_JOURNAL_LIMIT = 16;

/** Why a citizen set out on a journey. */
export type JourneyKind = "home" | "work" | "errand";

/**
 * One committed journey in a citizen's bounded decision journal: the moment
 * the citizen chose where to walk and started the route.
 */
export interface CitizenJourneyRecord {
  /** Tick the journey was committed on. */
  readonly tick: number;
  /** Simulated seconds elapsed since the sim started when it was committed. */
  readonly time: number;
  /** The kind of trip the citizen chose. */
  readonly kind: JourneyKind;
  /** Building the citizen set out toward. */
  readonly destinationBuildingId: string;
}

/** One observed arrival at the building a citizen's journey targeted. */
export interface CitizenArrivalRecord {
  /** Tick the arrival was observed on. */
  readonly tick: number;
  /** Simulated seconds elapsed since the sim started at arrival. */
  readonly time: number;
  /** Building the citizen arrived at. */
  readonly buildingId: string;
}

/** What a citizen is doing right now, read fresh from live agent state. */
export interface CitizenIntentState {
  /** "walking" while a route is underway, "idle" between journeys. */
  readonly state: "walking" | "idle";
  /** The journey kind underway; null while idle. */
  readonly kind: JourneyKind | null;
  /** Target building underway; null while idle. */
  readonly destinationBuildingId: string | null;
}

/** Placement kinds that house residents. */
const RESIDENTIAL_TYPES: readonly string[] = ["house"];

/** Placement kinds that employ residents; farms employ the outlying villages. */
const WORKPLACE_TYPES: readonly string[] = [
  "office",
  "factory",
  "warehouse",
  "grocery",
  "restaurant",
  "farm",
];

/** The seven need keys, in the canonical order the needs module reports them. */
const NEED_KEYS: readonly NeedKey[] = [
  "hunger",
  "thirst",
  "energy",
  "hygiene",
  "comfort",
  "social",
  "leisure",
];

/**
 * Maximum need urgency at or above which an idle agent acts on a need:
 * below it, agents wander on the ordinary home/work/errand bias instead.
 */
const NEED_DECISION_THRESHOLD = 0.15;

/**
 * Seconds an agent waits after a need-driven decision yields no usable
 * venue or route, so a shut or unaffordable choice cannot turn every tick
 * into a failed decision.
 */
const NEED_FAILURE_COOLDOWN_SECONDS = 10;

/**
 * Starting balance per resident. Citizens spawn with zero money by default,
 * which would make every costed activity (eat costs 5) permanently
 * ineligible; a small flat grant keeps the decision layer's affordability
 * rule honest end to end.
 */
const RESIDENT_START_MONEY = 50;

/** Name pool for spawned residents; ids stay unique, names may repeat. */
const NAME_POOL: readonly string[] = [
  "Alice",
  "Bruno",
  "Carla",
  "Dev",
  "Elena",
  "Farid",
  "Greta",
  "Hugo",
  "Ines",
  "Jonas",
  "Kira",
  "Liam",
  "Maya",
  "Nils",
  "Olga",
  "Pete",
  "Quinn",
  "Rosa",
  "Samir",
  "Tara",
  "Umar",
  "Vera",
  "Wen",
  "Xiomara",
  "Yusuf",
  "Zoe",
];

/**
 * World definition sized for the scale target: a 12×12-block road grid
 * shared by three settlements — one dense city at the centre, a town and a
 * village on the outskirts — plus the countryside between them. Density and
 * district mixes come from each tier's profile in `src/world/settlements`;
 * terrain draws on its own labelled RNG streams, so the layout stays
 * reproducible seed to seed.
 */
export const SCALE_CITY_DEFINITION: WorldDefinition = {
  id: "scale-city",
  name: "Scale City",
  map: { width: 560, depth: 560 },
  terrain: { kind: "generated" },
  grid: {
    columns: 13,
    rows: 13,
    blockSize: 44,
    roadWidth: 8,
    jitterMax: 3,
  },
  settlements: [
    { id: "capital", type: "city", name: "Capital", populationTarget: 700 },
    { id: "elmwood", type: "town", name: "Elmwood", populationTarget: 180 },
    {
      id: "thornfield",
      type: "village",
      name: "Thornfield",
      populationTarget: 120,
    },
  ],
};

/**
 * Share of city residents whose workplace is deliberately placed in another
 * settlement, so commuters cross the regional road network daily instead of
 * every trip staying inside one neighbourhood.
 */
const CITY_COMMUTER_FRACTION = 0.25;

/** A generated city assembled into sim entities ready to run at scale. */
export interface ScaleCityWorld {
  /** The seed the layout was generated from. */
  readonly seed: number;
  /** The deterministic layout every entity below was derived from. */
  readonly city: GeneratedCity;
  /** Road grid plus one door node and edge pair per building. */
  readonly navGraph: NavGraph;
  /** One entity per generated placement, doors matching the graph's nodes. */
  readonly buildings: readonly Building[];
  /** The spawned population, homed across residential placements. */
  readonly citizens: readonly Citizen[];
}

export interface CreateScaleCityWorldOptions {
  /** Layout and identity seed; integer, validated by the generator. */
  readonly seed?: number;
  /** Number of residents to spawn; positive integer. */
  readonly population?: number;
  /** World shape to generate; defaults to the scale-target definition. */
  readonly definition?: WorldDefinition;
}

/**
 * Assembles the scale city: generates the seeded layout, converts it to a
 * navigation graph, builds one entity per placement, and spawns `population`
 * deterministic citizens homed across residential buildings. Fully pure —
 * the same options always produce deep-equal output.
 */
export function createScaleCityWorld(
  options: CreateScaleCityWorldOptions = {}
): ScaleCityWorld {
  const seed = options.seed ?? DEFAULT_SCALE_SEED;
  const population = options.population ?? DEFAULT_SCALE_POPULATION;
  const definition = options.definition ?? SCALE_CITY_DEFINITION;
  if (!Number.isInteger(population) || population < 1) {
    throw new RangeError(
      `scale population must be a positive integer, got ${String(population)}`
    );
  }

  const city = generateCity(seed, definition);
  const navGraph = toNavGraph(city);
  const buildings = city.buildings.map((placement) =>
    createBuilding(placement.id, placement.type, placement.position)
  );

  const homes = buildings.filter((b) => RESIDENTIAL_TYPES.includes(b.type));
  const works = buildings.filter((b) => WORKPLACE_TYPES.includes(b.type));
  if (homes.length === 0) {
    throw new Error(
      `definition "${definition.id}" places no residential buildings, so the population would have no homes`
    );
  }

  const rand = createRng(seed, "scale-population");
  const citizens: Citizen[] = [];
  const settlements = city.settlements ?? [];
  if (settlements.length > 0) {
    spawnAcrossSettlements({
      city,
      settlements,
      placements: city.buildings,
      buildings,
      population,
      rand,
      citizens,
    });
  } else {
    for (let i = 0; i < population; i++) {
      const home = homes[i % homes.length];
      const job = works.length > 0 ? works[i % works.length] : null;
      const spawn: Position = {
        x: home.entryPoint.x + rand.nextFloat(-1.5, 1.5),
        y: 0,
        z: home.entryPoint.z + rand.nextFloat(-1.5, 1.5),
      };
      const citizen = createCitizen(
        `citizen-${i}`,
        rand.pick(NAME_POOL),
        rand.nextInt(0, 0x7fffffff),
        spawn
      );
      // The Citizen interface is readonly for consumers; assigning home and
      // workplace here follows the same cast-the-frozen-record convention
      // src/sim/movement.ts uses for position.
      const mutable = citizen as {
        homeBuildingId: string | null;
        workBuildingId: string | null;
        money: { amount: number; currency: string };
      };
      mutable.homeBuildingId = home.id;
      mutable.workBuildingId = job?.id ?? null;
      mutable.money = { amount: RESIDENT_START_MONEY, currency: "USD" };
      citizens.push(citizen);
    }
  }

  return { seed, city, navGraph, buildings, citizens };
}

/** Inputs the settlement-aware spawner needs from the assembled world. */
interface SettlementSpawnContext {
  /** The generated layout the links and settlements are read from. */
  readonly city: GeneratedCity;
  readonly settlements: readonly GeneratedSettlement[];
  /** Placements in the same order as `buildings`. */
  readonly placements: GeneratedCity["buildings"];
  readonly buildings: readonly Building[];
  readonly population: number;
  readonly rand: Rng;
  readonly citizens: Citizen[];
}

/**
 * Homes every resident inside one settlement and points most workplaces
 * locally, then sends a seeded fraction of city residents across the region
 * via the settlement links — the daily commute between Capital and its
 * towns and villages. Fully seeded: the same world always spawns the same
 * people with the same homes and jobs.
 */
function spawnAcrossSettlements(context: SettlementSpawnContext): void {
  const {
    city,
    settlements,
    placements,
    buildings,
    population,
    rand,
    citizens,
  } = context;

  const buildingById = new Map(
    buildings.map((building) => [building.id, building])
  );
  const settlementOfDistrict = new Map<string, string>();
  for (const settlement of settlements) {
    for (const districtId of settlement.districtIds) {
      settlementOfDistrict.set(districtId, settlement.id);
    }
  }

  const homesBySettlement = new Map<string, Building[]>();
  const worksBySettlement = new Map<string, Building[]>();
  for (const placement of placements) {
    const settlementId = settlementOfDistrict.get(placement.districtId);
    if (settlementId === undefined) continue;
    const building = buildingById.get(placement.id);
    if (building === undefined) continue;
    if (RESIDENTIAL_TYPES.includes(building.type)) {
      pushUnique(homesBySettlement, settlementId, building);
    }
    if (WORKPLACE_TYPES.includes(building.type)) {
      pushUnique(worksBySettlement, settlementId, building);
    }
  }

  // Linked settlements that hold workplaces, nearest first: where a city
  // commuter's job sits when they leave the capital to work elsewhere.
  const links = buildSettlementLinks(city);
  const destinationsBySettlement = new Map<string, string[]>();
  const typeById = new Map(settlements.map((s) => [s.id, s.type]));
  for (const settlement of settlements) {
    const destinations = links
      .filter(
        (link) => link.fromId === settlement.id || link.toId === settlement.id
      )
      .map((link) => ({
        other: link.fromId === settlement.id ? link.toId : link.fromId,
        distance: link.distance,
      }))
      .sort(
        (a, b) =>
          a.distance - b.distance ||
          (a.other < b.other ? -1 : a.other > b.other ? 1 : 0)
      )
      .filter((entry) => (worksBySettlement.get(entry.other) ?? []).length > 0)
      .map((entry) => entry.other);
    destinationsBySettlement.set(settlement.id, destinations);
  }

  const allocation = allocatePopulation(
    population,
    settlements.map((settlement) => settlement.populationTarget)
  );
  const settlementSequence: string[] = [];
  settlements.forEach((settlement, index) => {
    for (let n = 0; n < allocation[index]; n++) {
      settlementSequence.push(settlement.id);
    }
  });

  const homeCursor = new Map<string, number>();
  const workCursor = new Map<string, number>();
  let fallbackWorkCursor = 0;
  let commuterStep = 0;

  // Global pools behind per-settlement buckets: used only when a settlement
  // holds no workplace or no home of its own.
  const allWorks = buildings.filter((building) =>
    WORKPLACE_TYPES.includes(building.type)
  );
  const allHomes = buildings.filter((building) =>
    RESIDENTIAL_TYPES.includes(building.type)
  );

  for (let i = 0; i < population; i++) {
    const settlementId = settlementSequence[i];
    const roll = rand.next();
    const localWorks = worksBySettlement.get(settlementId) ?? [];
    let job: Building | null = null;
    if (
      roll < CITY_COMMUTER_FRACTION &&
      typeById.get(settlementId) === "city"
    ) {
      const destinations = destinationsBySettlement.get(settlementId) ?? [];
      if (destinations.length > 0) {
        const destinationId = destinations[commuterStep % destinations.length];
        commuterStep++;
        job = takeCycled(
          workCursor,
          destinationId,
          worksBySettlement.get(destinationId)!
        );
      }
    }
    if (job === null) {
      job =
        localWorks.length > 0
          ? takeCycled(workCursor, settlementId, localWorks)
          : allWorks.length > 0
            ? allWorks[fallbackWorkCursor++ % allWorks.length]
            : null;
    }

    const localHomes = homesBySettlement.get(settlementId) ?? [];
    const homeList = localHomes.length > 0 ? localHomes : allHomes;
    // A settlement whose stock ran out borrows the global home pool under a
    // shared cursor so no resident is ever left without a door.
    const homeKey = localHomes.length > 0 ? settlementId : "*";
    const home = takeCycled(homeCursor, homeKey, homeList);

    const spawn: Position = {
      x: home.entryPoint.x + rand.nextFloat(-1.5, 1.5),
      y: 0,
      z: home.entryPoint.z + rand.nextFloat(-1.5, 1.5),
    };
    const citizen = createCitizen(
      `citizen-${i}`,
      rand.pick(NAME_POOL),
      rand.nextInt(0, 0x7fffffff),
      spawn
    );
    // The Citizen interface is readonly for consumers; assigning home and
    // workplace here follows the same cast-the-frozen-record convention
    // src/sim/movement.ts uses for position.
    const mutable = citizen as {
      homeBuildingId: string | null;
      workBuildingId: string | null;
      money: { amount: number; currency: string };
    };
    mutable.homeBuildingId = home.id;
    mutable.workBuildingId = job?.id ?? null;
    mutable.money = { amount: RESIDENT_START_MONEY, currency: "USD" };
    citizens.push(citizen);
  }
}

/**
 * Splits `population` across settlements by their targets with largest-remainder
 * rounding: shares never drift from the totals, and ties fall to declaration
 * order, keeping the allocation reproducible.
 */
function allocatePopulation(
  population: number,
  targets: readonly number[]
): number[] {
  const total = targets.reduce((sum, target) => sum + target, 0);
  const raw = targets.map((target) => (population * target) / total);
  const counts = raw.map(Math.floor);
  let remaining = population - counts.reduce((sum, count) => sum + count, 0);
  const order = raw
    .map((_value, index) => index)
    .sort(
      (a, b) =>
        raw[b] - Math.floor(raw[b]) - (raw[a] - Math.floor(raw[a])) || a - b
    );
  for (const index of order) {
    if (remaining <= 0) break;
    counts[index] += 1;
    remaining -= 1;
  }
  return counts;
}

/** Hands out the next building of one bucket, cycling when it runs around. */
function takeCycled(
  cursors: Map<string, number>,
  key: string,
  list: readonly Building[]
): Building {
  const index = cursors.get(key) ?? 0;
  cursors.set(key, index + 1);
  return list[index % list.length];
}

function pushUnique(
  buckets: Map<string, Building[]>,
  key: string,
  building: Building
): void {
  let list = buckets.get(key);
  if (list === undefined) {
    list = [];
    buckets.set(key, list);
  }
  list.push(building);
}

/** Options tuning how the population walks and decides. */
export interface PopulationSimOptions {
  /** Walking speed in world units per second. */
  readonly walkSpeed?: number;
  /** Ticks between decision opportunities per citizen; higher spreads load. */
  readonly decideIntervalTicks?: number;
  /** Cell size of the spatial grid answering "nearby destination" queries. */
  readonly gridCellSize?: number;
  /** Radius of the nearby-destination query, in world units. */
  readonly errandRadius?: number;
  /**
   * Optional per-citizen cadence gate; without one every citizen steps
   * every tick. A gated citizen banks its skipped seconds and replays them
   * together on a due tick, so reduced frequency never drops simulated time.
   */
  readonly updateGate?: (citizenId: string, tick: number) => boolean;
  /**
   * Entries kept in each citizen's decision and arrival journals; the oldest
   * entry is dropped once the bound is exceeded. Must be a positive integer.
   */
  readonly journalLimit?: number;
}

/** Per-agent walking and dwelling state; kept outside the frozen Citizen. */
interface Agent {
  readonly citizen: Citizen;
  readonly rng: Rng;
  readonly homeEntryNode: string | null;
  readonly workEntryNode: string | null;
  path: readonly string[] | null;
  segmentIndex: number;
  targetNodeId: string | null;
  /** Tick the agent arrived and went idle; null while walking. */
  idleSinceTick: number | null;
  /** Ticks the agent stands still after arriving before deciding again. */
  dwellTicks: number;
  /** Simulated seconds banked while the update gate deferred this agent. */
  pendingSeconds: number;
  /**
   * True when a decision opportunity fell due while the update gate held
   * this agent. Band-update phases and decision-cadence phases can stay
   * disjoint forever under a static focus point, so a dropped opportunity
   * would freeze the agent; the latch replays it on the next ungated tick.
   */
  missedDecision: boolean;
  /** Bounded journal of committed journeys, oldest first. */
  readonly journeys: CitizenJourneyRecord[];
  /** Bounded journal of observed arrivals, oldest first. */
  readonly arrivals: CitizenArrivalRecord[];
  /** Journey kind currently underway; null while idle. */
  currentKind: JourneyKind | null;
  /** Destination building currently underway; null while idle. */
  currentDestinationId: string | null;
  /** Counts this agent's need-driven decisions so seeded jitter evolves. */
  decisionIndex: number;
  /** Catalog activity chosen for a need-relief trip; null otherwise. */
  activeActivityId: ActivityId | null;
  /** Simulated seconds before which the agent makes no need-driven decision. */
  cooldownUntil: number;
}

/** Chance a decision heads straight home / straight to work; rest are errands. */
const HOME_BIAS = 0.4;
const WORK_BIAS = 0.3;
/** Arrival dwell range in ticks (at 10 Hz: 2–10 seconds standing around). */
const MIN_DWELL_TICKS = 20;
const MAX_DWELL_TICKS = 100;

/**
 * Drives a scale population over a {@link ScaleCityWorld}.
 *
 * Every citizen genuinely walks the navigation graph: routes come from the
 * shared cached A* pathfinder, movement consumes distance along edges at the
 * walk speed, and destinations are chosen when the staggered decision
 * cadence fires for that citizen. Decisions spread across ticks through
 * `CadenceScheduler` so no single tick recomputes the whole population, and
 * errand destinations come from a `SpatialGrid` query over building entries
 * near the citizen rather than a full sweep.
 *
 * Needs accumulate for every stepping agent with its own simulated seconds;
 * once any need reaches the decision threshold, the utility-AI layer
 * (`decideActivity`) overrides the random bias and routes the agent to a
 * venue hosting the chosen activity, and arrival applies the activity's
 * catalog relief.
 *
 * Determinism: agents step in registration order, each with its own seeded
 * stream, and scheduler phases are pure functions of their inputs, so the
 * same world stepped with the same (dt, tick) sequence yields identical
 * positions.
 */
export class PopulationSim {
  private readonly world: ScaleCityWorld;
  private readonly graph: NavGraph;
  private readonly nodeById = new Map<string, NavNode>();
  private readonly agents: Agent[] = [];
  private readonly agentsById = new Map<string, Agent>();
  private readonly entrances: SpatialGrid;
  private readonly scheduler: CadenceScheduler;
  private readonly walkSpeed: number;
  private readonly errandRadius: number;
  private readonly journalLimit: number;
  /** City buildings viewed through the host categories the catalog matches. */
  private readonly candidateViews: {
    readonly id: string;
    readonly type: string;
  }[];
  private readonly updateGate:
    ((citizenId: string, tick: number) => boolean) | null;
  private deferredUpdateCount = 0;
  private simSeconds = 0;

  constructor(world: ScaleCityWorld, options: PopulationSimOptions = {}) {
    this.world = world;
    this.graph = world.navGraph;
    this.walkSpeed = options.walkSpeed ?? WALK_SPEED;
    this.errandRadius = options.errandRadius ?? 60;
    this.journalLimit = options.journalLimit ?? DEFAULT_JOURNAL_LIMIT;
    if (!Number.isInteger(this.journalLimit) || this.journalLimit < 1) {
      throw new RangeError(
        `journalLimit must be a positive integer, got ${String(options.journalLimit)}`
      );
    }
    this.updateGate = options.updateGate ?? null;
    for (const node of this.graph.nodes) {
      this.nodeById.set(node.id, node);
    }

    // The decision layer matches coarse host categories ("commercial",
    // "residential", ...), while scale-world buildings carry refined kinds
    // ("restaurant", "house", ...); candidates are pre-mapped once here.
    this.candidateViews = world.buildings.map((building) => ({
      id: building.id,
      type: hostCategory(building.type),
    }));

    this.entrances = new SpatialGrid(options.gridCellSize ?? 24);
    for (const building of world.buildings) {
      this.entrances.insert(building.id, building.entryPoint);
    }

    const decideInterval = options.decideIntervalTicks ?? 12;
    this.scheduler = new CadenceScheduler({ salt: "population" });
    this.scheduler.defineSystem("decide", decideInterval);

    const rand = createRng(world.seed, "population-sim");
    for (const citizen of world.citizens) {
      this.scheduler.register(citizen.id);
      const agent: Agent = {
        citizen,
        rng: createRng(world.seed ^ hashText(citizen.id), "agent"),
        homeEntryNode: this.resolveEntryNode(citizen.homeBuildingId),
        workEntryNode: this.resolveEntryNode(citizen.workBuildingId),
        path: null,
        segmentIndex: 0,
        targetNodeId: null,
        idleSinceTick: null,
        dwellTicks: rand.nextInt(0, 30),
        pendingSeconds: 0,
        missedDecision: false,
        journeys: [],
        arrivals: [],
        currentKind: null,
        currentDestinationId: null,
        decisionIndex: 0,
        activeActivityId: null,
        cooldownUntil: 0,
      };
      this.agents.push(agent);
      this.agentsById.set(citizen.id, agent);
    }
  }

  /** The simulated citizens; positions mutate as they walk. */
  get citizens(): readonly Citizen[] {
    return this.world.citizens;
  }

  /** Number of tracked agents. */
  get size(): number {
    return this.agents.length;
  }

  /**
   * Committed journeys for one citizen, oldest first; empty for an unknown
   * id. The journal is bounded by the configured limit — the oldest entry is
   * dropped as new ones arrive — and callers observe it read-only.
   */
  journeysOf(citizenId: string): readonly CitizenJourneyRecord[] {
    return [...(this.agentsById.get(citizenId)?.journeys ?? [])];
  }

  /**
   * Observed arrivals for one citizen, oldest first; empty for an unknown
   * id. Bounded by the same configured limit as the decision journal.
   */
  arrivalsOf(citizenId: string): readonly CitizenArrivalRecord[] {
    return [...(this.agentsById.get(citizenId)?.arrivals ?? [])];
  }

  /**
   * What the citizen is doing right now, or null for an unknown id: the
   * journey kind and destination while walking, idle between journeys.
   */
  intentOf(citizenId: string): CitizenIntentState | null {
    const agent = this.agentsById.get(citizenId);
    if (agent === undefined) {
      return null;
    }
    return {
      state: agent.path === null ? "idle" : "walking",
      kind: agent.currentKind,
      destinationBuildingId: agent.currentDestinationId,
    };
  }

  /**
   * Cumulative agent-steps the update gate deferred; zero without a gate.
   * Exposed so the saving a distance-banded cadence produces is measurable
   * rather than asserted from the inside.
   */
  get skippedUpdates(): number {
    return this.deferredUpdateCount;
  }

  /**
   * Replaces the decision interval in ticks; used by the adaptive-detail
   * governor to stretch decision cadence when frames run long. Registration
   * and phases survive; only future firings change.
   */
  setDecisionInterval(intervalTicks: number): void {
    this.scheduler.defineSystem("decide", intervalTicks);
  }

  /** Advances every agent by `dt` seconds on the given tick. */
  step(dt: number, tick: number): void {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`dt must be a non-negative finite number`);
    }
    this.simSeconds += dt;
    const due = new Set(this.scheduler.dueEntities("decide", tick));

    for (const agent of this.agents) {
      if (
        this.updateGate !== null &&
        !this.updateGate(agent.citizen.id, tick)
      ) {
        // Bank the skipped seconds: a gated agent replays them together
        // with the current tick's on its next due tick, so slowing never
        // silently drops simulated time.
        agent.pendingSeconds += dt;
        // An idle agent whose decision came due while gated keeps the
        // opportunity: latching it guarantees progress even when the band
        // and decision schedules never coincide again.
        if (agent.path === null && due.has(agent.citizen.id)) {
          agent.missedDecision = true;
        }
        this.deferredUpdateCount += 1;
        continue;
      }
      const effectiveDt = dt + agent.pendingSeconds;
      agent.pendingSeconds = 0;
      // Needs advance with the agent's own simulated time — banked gated
      // seconds included — so a reduced update cadence never mutes urgency.
      if (effectiveDt > 0) {
        this.advanceNeeds(agent, effectiveDt);
      }

      if (agent.path === null) {
        // Idle: mark the arrival moment on first contact, then act on a due
        // decision once the dwell has elapsed.
        if (agent.idleSinceTick === null) {
          agent.idleSinceTick = tick;
        }
        if (
          (due.has(agent.citizen.id) || agent.missedDecision) &&
          tick - agent.idleSinceTick >= agent.dwellTicks
        ) {
          const started = this.decide(agent, tick);
          // The latch clears only once a journey actually started; a failed
          // decision must not strand the agent until the next coinciding
          // schedule tick, which under a static focus may never come.
          if (started) {
            agent.missedDecision = false;
          }
        }
        continue;
      }

      let budget = this.walkSpeed * effectiveDt;
      // The Citizen interface is readonly for consumers; movement owns the
      // position field, following the cast convention in src/sim/movement.ts.
      const mutable = agent.citizen as { position: Position };
      while (budget > 0 && agent.segmentIndex < agent.path.length - 1) {
        const currentNode = this.nodeById.get(agent.path[agent.segmentIndex]);
        const nextNode = this.nodeById.get(agent.path[agent.segmentIndex + 1]);
        if (!currentNode || !nextNode) {
          // Invalid node reference — stop movement.
          break;
        }
        const position = mutable.position;
        const segDx = nextNode.position.x - currentNode.position.x;
        const segDz = nextNode.position.z - currentNode.position.z;
        const segDist = Math.hypot(segDx, segDz);
        const toNextDx = nextNode.position.x - position.x;
        const toNextDz = nextNode.position.z - position.z;
        const distToNext = Math.hypot(toNextDx, toNextDz);

        if (segDist === 0) {
          // Zero-length segment: skip to the next.
          agent.segmentIndex++;
          continue;
        }
        if (distToNext <= budget) {
          mutable.position = { ...nextNode.position };
          agent.segmentIndex++;
          budget -= distToNext;
        } else {
          mutable.position = {
            x: position.x + (toNextDx / segDist) * budget,
            y: position.y,
            z: position.z + (toNextDz / segDist) * budget,
          };
          budget = 0;
        }
      }

      if (agent.segmentIndex >= agent.path.length - 1) {
        // Arrived: stand still for a fresh random dwell, then re-decide.
        if (agent.currentDestinationId !== null) {
          pushBounded(
            agent.arrivals,
            {
              tick,
              time: this.simSeconds,
              buildingId: agent.currentDestinationId,
            },
            this.journalLimit
          );
        }
        this.completeActivity(agent);
        agent.path = null;
        agent.targetNodeId = null;
        agent.segmentIndex = 0;
        agent.idleSinceTick = tick;
        agent.dwellTicks = agent.rng.nextInt(MIN_DWELL_TICKS, MAX_DWELL_TICKS);
        agent.currentKind = null;
        agent.currentDestinationId = null;
      }
    }
  }

  /**
   * Chooses and starts a route for one idle agent; leaves it idle on
   * failure. Returns true when a journey was committed.
   *
   * A biting need outweighs wandering: once any need reaches the decision
   * threshold, the utility-AI layer picks an activity and venue first; the
   * ordinary home/work/errand bias remains as the fallback whenever that
   * choice yields no usable route.
   */
  private decide(agent: Agent, tick: number): boolean {
    if (this.simSeconds < agent.cooldownUntil) {
      return false;
    }
    if (this.hasUrgentNeed(agent)) {
      if (this.decideForNeed(agent, tick)) {
        return true;
      }
      // No venue or route carried the chosen activity: back off briefly so
      // a shut or unaffordable choice cannot freeze the agent in a
      // fail-decide loop, then let the ordinary bias take over.
      agent.cooldownUntil = this.simSeconds + NEED_FAILURE_COOLDOWN_SECONDS;
    }
    const roll = agent.rng.next();
    let targetNode: string | null = null;
    let kind: JourneyKind = "errand";
    let destinationBuildingId: string | null = null;
    if (roll < HOME_BIAS) {
      targetNode = agent.homeEntryNode;
      kind = "home";
      destinationBuildingId = agent.citizen.homeBuildingId;
    } else if (roll < HOME_BIAS + WORK_BIAS) {
      targetNode = agent.workEntryNode;
      kind = "work";
      destinationBuildingId = agent.citizen.workBuildingId;
    }
    if (targetNode === null) {
      const errand = this.pickErrandTarget(agent);
      if (errand === null) {
        return false;
      }
      targetNode = errand.nodeId;
      kind = "errand";
      destinationBuildingId = errand.buildingId;
    }
    if (targetNode === null) {
      return false;
    }

    const startNode = findNearestNode(this.graph, agent.citizen.position);
    if (startNode === null || startNode === targetNode) {
      return false;
    }
    const path = findPath(this.graph, startNode, targetNode);
    if (path === null || path.length < 2) {
      return false;
    }
    agent.path = path;
    agent.segmentIndex = 0;
    agent.targetNodeId = targetNode;
    agent.idleSinceTick = null;
    agent.currentKind = kind;
    agent.currentDestinationId = destinationBuildingId;
    if (destinationBuildingId !== null) {
      // A committed journey is the observable decision: record what the
      // citizen chose only once the route actually exists to carry it out.
      pushBounded(
        agent.journeys,
        { tick, time: this.simSeconds, kind, destinationBuildingId },
        this.journalLimit
      );
    }
    return true;
  }

  /** True when any need has reached the urgency floor for acting on it. */
  private hasUrgentNeed(agent: Agent): boolean {
    const needs = agent.citizen.needs as Record<NeedKey, number>;
    for (const key of NEED_KEYS) {
      if (needs[key] >= NEED_DECISION_THRESHOLD) {
        return true;
      }
    }
    return false;
  }

  /**
   * Routes one urgent agent toward the venue the utility-AI decision chose
   * for it; returns false when the decision names no reachable venue, which
   * the caller cools down and falls back from. Pure decision input:
   * candidates, money, personality, and seeds all come from deterministic
   * world state.
   */
  private decideForNeed(agent: Agent, tick: number): boolean {
    const decision = decideActivity(this.buildNeedContext(agent));
    agent.decisionIndex += 1;
    if (decision.destinationBuildingId === null) {
      return false;
    }
    const targetNode = this.resolveEntryNode(decision.destinationBuildingId);
    if (targetNode === null) {
      return false;
    }
    const startNode = findNearestNode(this.graph, agent.citizen.position);
    if (startNode === null || startNode === targetNode) {
      return false;
    }
    const path = findPath(this.graph, startNode, targetNode);
    if (path === null || path.length < 2) {
      return false;
    }
    agent.path = path;
    agent.segmentIndex = 0;
    agent.targetNodeId = targetNode;
    agent.idleSinceTick = null;
    agent.currentKind = "errand";
    agent.currentDestinationId = decision.destinationBuildingId;
    agent.activeActivityId = decision.activityId;
    // The label rides on the citizen entity so observers see what the
    // decision committed to while the trip is underway.
    const mutable = agent.citizen as unknown as {
      currentActivity: string | null;
    };
    mutable.currentActivity = getActivity(decision.activityId).label;
    pushBounded(
      agent.journeys,
      {
        tick,
        time: this.simSeconds,
        kind: "errand",
        destinationBuildingId: decision.destinationBuildingId,
      },
      this.journalLimit
    );
    return true;
  }

  /** Builds the pure decision context for one urgent, idle agent. */
  private buildNeedContext(agent: Agent): DecisionContext {
    const extended = agent.citizen as unknown as {
      identity?: { appearanceSeed?: number };
      personality?: CitizenPersonality | null;
    };
    return {
      needs: agent.citizen.needs as Record<NeedKey, number>,
      personality: extended.personality ?? null,
      homeBuildingId: agent.citizen.homeBuildingId,
      workBuildingId: agent.citizen.workBuildingId,
      money: agent.citizen.money.amount,
      candidates: this.candidateViews,
      seed: extended.identity?.appearanceSeed ?? 0,
      decisionIndex: agent.decisionIndex,
    };
  }

  /** Advances one agent's needs by its own simulated seconds. */
  private advanceNeeds(agent: Agent, dt: number): void {
    const next = accumulateNeeds(
      agent.citizen.needs as Record<NeedKey, number>,
      dt,
      DEFAULT_NEED_CONFIG
    );
    this.writeNeeds(agent, next);
  }

  /**
   * Applies the arriving agent's chosen activity relief once, at the venue:
   * each relieved need drops by the catalog amount, clamped at its lower
   * bound, so completing an eat always lowers hunger below where it stood
   * before the trip.
   */
  private completeActivity(agent: Agent): void {
    const activityId = agent.activeActivityId;
    if (activityId === null) {
      return;
    }
    const relieves = getActivity(activityId).relieves;
    const current = agent.citizen.needs as Record<NeedKey, number>;
    const next = { ...current };
    for (const [key, amount] of Object.entries(relieves)) {
      if (amount === undefined) {
        continue;
      }
      const needKey = key as NeedKey;
      next[needKey] = Math.max(
        DEFAULT_NEED_CONFIG[needKey].lower,
        current[needKey] - amount
      );
    }
    this.writeNeeds(agent, next);
    agent.activeActivityId = null;
    const mutable = agent.citizen as unknown as {
      currentActivity: string | null;
    };
    mutable.currentActivity = "idle";
  }

  /** Stores one accumulated record in both of the citizen's need views. */
  private writeNeeds(agent: Agent, next: Record<NeedKey, number>): void {
    // The citizen carries two need stores — the frozen interface's record
    // and the typed view downstream modules read — and both must always
    // show the same values; replacing them together keeps that invariant.
    const mutable = agent.citizen as unknown as {
      needs: Record<string, number>;
      typedNeeds: CitizenNeeds;
    };
    mutable.needs = { ...next } as Record<string, number>;
    mutable.typedNeeds = { ...next } as CitizenNeeds;
  }

  /**
   * Errand destination: a building entrance within `errandRadius` of the
   * agent, drawn from the spatial grid so the query cost scales with local
   * density instead of the city size. Falls back to any building when the
   * agent stands somewhere without nearby entrances.
   */
  private pickErrandTarget(
    agent: Agent
  ): { readonly nodeId: string; readonly buildingId: string } | null {
    const nearby = this.entrances.queryRadius(
      agent.citizen.position,
      this.errandRadius
    );
    const buildingId =
      nearby.length > 0
        ? agent.rng.pick(nearby)
        : agent.rng.pick(this.world.buildings).id;
    const nodeId = this.resolveEntryNode(buildingId);
    if (nodeId === null) {
      return null;
    }
    return { nodeId, buildingId };
  }

  /**
   * Entry node id for a building, validated against the graph; falls back to
   * the node nearest the entrance point when the expected id is absent.
   */
  private resolveEntryNode(buildingId: string | null): string | null {
    if (buildingId === null) {
      return null;
    }
    const expected = `${buildingId}-entry`;
    if (this.nodeById.has(expected)) {
      return expected;
    }
    const building = this.world.buildings.find((b) => b.id === buildingId);
    if (building === undefined) {
      return null;
    }
    return findNearestNode(this.graph, building.entryPoint);
  }
}

/** FNV-1a-style 32-bit hash, the scheme the scheduler and world gen share. */
function hashText(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Maps a generated placement kind onto the coarse host category the
 * activity catalog matches ("residential", "commercial", "industrial",
 * "civic"). Unrefined kinds keep their own name; anything else reads as
 * civic so every building stays a plausible venue.
 */
function hostCategory(type: string): string {
  switch (type) {
    case "house":
      return "residential";
    case "restaurant":
    case "grocery":
    case "office":
      return "commercial";
    case "factory":
    case "warehouse":
    case "waste":
      return "industrial";
    default:
      return "civic";
  }
}

/** Appends one entry and drops the oldest once the bound is exceeded. */
function pushBounded<T>(list: T[], entry: T, limit: number): void {
  list.push(entry);
  if (list.length > limit) {
    list.splice(0, list.length - limit);
  }
}
