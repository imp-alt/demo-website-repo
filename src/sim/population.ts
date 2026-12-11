import type { Building, Citizen, Position } from "../core/types/index.js";
import type { NavGraph, NavNode } from "../nav/types.js";
import { findNearestNode, findPath } from "../nav/pathfinding.js";
import { generateCity, toNavGraph } from "../world/generation/generate.js";
import { createRng, type Rng } from "../world/generation/rng.js";
import type {
  GeneratedCity,
  WorldDefinition,
} from "../world/generation/types.js";
import { createBuilding } from "./buildings.js";
import { createCitizen } from "./citizen.js";
import { WALK_SPEED } from "./movement-types.js";
import { CadenceScheduler } from "./perf/scheduler.js";
import { SpatialGrid } from "./perf/grid.js";

/** Seed used when the caller does not supply one, keeping the demo stable. */
export const DEFAULT_SCALE_SEED = 424242;

/** Resident count used when the caller does not supply one. */
export const DEFAULT_SCALE_POPULATION = 1000;

/** Placement kinds that house residents. */
const RESIDENTIAL_TYPES: readonly string[] = ["house"];

/** Placement kinds that employ residents. */
const WORKPLACE_TYPES: readonly string[] = [
  "office",
  "factory",
  "warehouse",
  "grocery",
  "restaurant",
];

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
 * World definition sized for the scale target: a 9×9-block road grid whose
 * five districts place a few hundred buildings, enough residential stock to
 * home 1,000 residents several-to-a-building.
 */
export const SCALE_CITY_DEFINITION: WorldDefinition = {
  id: "scale-city",
  name: "Scale City",
  map: { width: 480, depth: 480 },
  grid: {
    columns: 10,
    rows: 10,
    blockSize: 44,
    roadWidth: 8,
    jitterMax: 3,
  },
  districts: [
    {
      id: "old-town",
      kind: "residential",
      buildingTypes: ["house"],
      buildingsPerBlock: 5,
    },
    {
      id: "market-district",
      kind: "commercial",
      buildingTypes: ["grocery", "office", "restaurant"],
      buildingsPerBlock: 3,
    },
    {
      id: "harbor-works",
      kind: "industrial",
      buildingTypes: ["warehouse", "factory", "waste"],
      buildingsPerBlock: 2,
    },
    {
      id: "green-quarter",
      kind: "park",
      buildingTypes: ["recreation"],
      buildingsPerBlock: 1,
    },
    {
      id: "civic-center",
      kind: "public",
      buildingTypes: ["school", "medical", "municipal", "transit"],
      buildingsPerBlock: 2,
    },
  ],
};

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
    };
    mutable.homeBuildingId = home.id;
    mutable.workBuildingId = job?.id ?? null;
    citizens.push(citizen);
  }

  return { seed, city, navGraph, buildings, citizens };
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
  private readonly entrances: SpatialGrid;
  private readonly scheduler: CadenceScheduler;
  private readonly walkSpeed: number;
  private readonly errandRadius: number;
  private readonly updateGate:
    ((citizenId: string, tick: number) => boolean) | null;
  private deferredUpdateCount = 0;

  constructor(world: ScaleCityWorld, options: PopulationSimOptions = {}) {
    this.world = world;
    this.graph = world.navGraph;
    this.walkSpeed = options.walkSpeed ?? WALK_SPEED;
    this.errandRadius = options.errandRadius ?? 60;
    this.updateGate = options.updateGate ?? null;
    for (const node of this.graph.nodes) {
      this.nodeById.set(node.id, node);
    }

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
      this.agents.push({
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
      });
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
        this.deferredUpdateCount += 1;
        continue;
      }
      const effectiveDt = dt + agent.pendingSeconds;
      agent.pendingSeconds = 0;

      if (agent.path === null) {
        // Idle: mark the arrival moment on first contact, then act on a due
        // decision once the dwell has elapsed.
        if (agent.idleSinceTick === null) {
          agent.idleSinceTick = tick;
        }
        if (
          due.has(agent.citizen.id) &&
          tick - agent.idleSinceTick >= agent.dwellTicks
        ) {
          this.decide(agent);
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
        agent.path = null;
        agent.targetNodeId = null;
        agent.segmentIndex = 0;
        agent.idleSinceTick = tick;
        agent.dwellTicks = agent.rng.nextInt(MIN_DWELL_TICKS, MAX_DWELL_TICKS);
      }
    }
  }

  /** Chooses and starts a route for one idle agent; leaves it idle on failure. */
  private decide(agent: Agent): void {
    const roll = agent.rng.next();
    let targetNode: string | null = null;
    if (roll < HOME_BIAS) {
      targetNode = agent.homeEntryNode;
    } else if (roll < HOME_BIAS + WORK_BIAS) {
      targetNode = agent.workEntryNode;
    }
    if (targetNode === null) {
      targetNode = this.pickErrandTarget(agent);
    }
    if (targetNode === null) {
      return;
    }

    const startNode = findNearestNode(this.graph, agent.citizen.position);
    if (startNode === null || startNode === targetNode) {
      return;
    }
    const path = findPath(this.graph, startNode, targetNode);
    if (path === null || path.length < 2) {
      return;
    }
    agent.path = path;
    agent.segmentIndex = 0;
    agent.targetNodeId = targetNode;
    agent.idleSinceTick = null;
  }

  /**
   * Errand destination: a building entrance within `errandRadius` of the
   * agent, drawn from the spatial grid so the query cost scales with local
   * density instead of the city size. Falls back to any building when the
   * agent stands somewhere without nearby entrances.
   */
  private pickErrandTarget(agent: Agent): string | null {
    const nearby = this.entrances.queryRadius(
      agent.citizen.position,
      this.errandRadius
    );
    const buildingId =
      nearby.length > 0
        ? agent.rng.pick(nearby)
        : agent.rng.pick(this.world.buildings).id;
    return this.resolveEntryNode(buildingId);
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
