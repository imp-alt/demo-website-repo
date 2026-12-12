import type { Building, Citizen, Position } from "../../core/types/index.js";
import type { NavGraph } from "../../nav/types.js";
import {
  closedCandidateIds,
  isOpenAt,
  normalizeHour,
} from "../../world/districts/activity.js";
import type { DistrictKind } from "../../world/districts/types.js";
import {
  isVenueOpenAt,
  venueHoursOf,
  type VenueHours,
} from "../../buildings/venue-hours.js";
import { createRng, type Rng } from "../../world/generation/rng.js";
import type { CitizenPersonality } from "../citizen-types.js";
import {
  travelActivity,
  type TravelActivity,
} from "../activities/travel/index.js";
import { decideActivity, getActivity } from "../decision/index.js";
import type { ActivityId, DecisionContext } from "../decision/types.js";
import {
  accumulateNeeds,
  DEFAULT_NEED_CONFIG,
  type NeedConfig,
  type NeedKey,
} from "../needs/index.js";
import { OccupancyTracker } from "../occupancy.js";
import { assembleCity, DEFAULT_POPULATION, DEFAULT_SEED } from "./assembly.js";
import type {
  CityBuilding,
  CitySimulationOptions,
  CitizenPhase,
  CitizenRuntimeState,
  CitizenUpdateGate,
  DecisionStats,
} from "./types.js";

/** The seven need keys, in the canonical order decisions report them. */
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
 * How long a citizen stays inside for each activity, in simulated seconds.
 * The stay length doubles as the relief pacing: an activity relieves its
 * needs evenly across its stay, so a full-urgency need is fully relieved by
 * the time the citizen walks out.
 */
const STAY_SECONDS: Readonly<Record<ActivityId, number>> = {
  eat: 45,
  drink: 20,
  sleep: 240,
  hygiene: 20,
  work: 240,
  "job-seek": 20,
  socialize: 45,
  "visit-friend": 60,
  leisure: 60,
  rest: 45,
};

/**
 * Minimum need urgency before an idle citizen leaves to act. Without the
 * floor, freshly spawned citizens with satisfied needs would scatter
 * immediately on jitter alone; with it, trips follow genuine need growth.
 */
const DECISION_THRESHOLD = 0.15;

/** Flat wage per completed work stay, keeping paid activities affordable. */
const WORK_WAGE = 25;

/** Cooldown bounds in simulated seconds after any commitment ends. */
const COOLDOWN_MIN_SECONDS = 2;
const COOLDOWN_SPAN_SECONDS = 4;

/**
 * Cooldown bounds after a trip fails terminally. District hours can close
 * every venue hosting a chosen activity while the citizen walks; retrying
 * on the short cooldown would turn the whole night into a fail-decide loop,
 * so failures wait out a slice of the district day instead.
 */
const FAILURE_COOLDOWN_MIN_SECONDS = 15;
const FAILURE_COOLDOWN_SPAN_SECONDS = 15;

/**
 * Citizen walk speed in world units per second for city trips. The global
 * movement default was tuned for the two-building reference slice; on a
 * generated city grid the same speed would make every errand outlast a
 * large share of the simulated day, so city trips move at a brisk walk.
 */
const CITY_WALK_SPEED = 3;

/** Simulated seconds per in-world day when the caller does not choose. */
const DEFAULT_SECONDS_PER_DAY = 600;

/** Starting hour of day when the caller does not choose. */
const DEFAULT_START_HOUR = 8;

/** Per-citizen runtime state owned by the loop; never rendered directly. */
interface Runner {
  readonly citizen: Citizen;
  readonly appearanceSeed: number;
  readonly personality: CitizenPersonality | null;
  /** Seeded stream driving this citizen's cooldown draws. */
  readonly decisionRng: Rng;
  phase: CitizenPhase;
  activityId: ActivityId | null;
  destinationId: string | null;
  /** Counts this citizen's decisions so seeded jitter evolves. */
  decisionIndex: number;
  /** Simulated time before which the citizen will not re-decide. */
  cooldownUntil: number;
  /** Simulated time the current stay ends; valid while inside. */
  stayEndsAt: number;
  /** Per-second relief rates applied while inside; null outside a stay. */
  reliefRates: Readonly<Partial<Record<NeedKey, number>>> | null;
  /** The active travel activity; non-null only while traveling. */
  travel: TravelActivity | null;
  /** Simulated seconds deferred by the update gate, flushed when due. */
  pendingSeconds: number;
}

function readPersonality(citizen: Citizen): CitizenPersonality | null {
  const extended = citizen as { personality?: CitizenPersonality | null };
  return extended.personality ?? null;
}

function readAppearanceSeed(citizen: Citizen): number {
  const extended = citizen as {
    identity?: { appearanceSeed?: number };
  };
  return extended.identity?.appearanceSeed ?? 0;
}

/** Mutable views of the frozen Citizen fields the city loop owns. */
interface MutableCitizenFields {
  position: Position;
  needs: Record<string, number>;
  money: { amount: number; currency: string };
  currentActivity: string | null;
}

/**
 * The city-scale simulation: a generated city of dozens of buildings running
 * a population of 100+ citizens through one genuine loop — needs accumulate,
 * utility-AI decisions pick an activity and a venue (district hours gate the
 * venues), the citizen travels the navigation graph, occupies the building
 * for the activity's stay while the stay relieves the catalog needs, then
 * exits and cools down before deciding again.
 *
 * Everything derives from the seed: world generation, the population, and
 * every decision carry no wall-clock or Math.random input, so two simulations
 * built from the same options evolve identically. The module owns the tick
 * semantics (`update(dt)`); rendering is a pure consumer of the exposed
 * read-only state.
 */
export class CitySimulation {
  /** Navigation graph: road grid plus door nodes for every building. */
  readonly navGraph: NavGraph;

  /** Every generated building as an entity with its kind and district. */
  readonly cityBuildings: readonly CityBuilding[];

  /** The simulated population. */
  readonly citizens: readonly Citizen[];

  private readonly runners: readonly Runner[];
  private readonly buildingById = new Map<string, Building>();
  private readonly districtKindById = new Map<string, DistrictKind>();
  private readonly candidateViews: readonly {
    readonly id: string;
    readonly type: string;
  }[];
  private readonly districtAwareCandidates: readonly {
    readonly id: string;
    readonly districtKind: DistrictKind;
  }[];
  /** Venues that publish operating hours, keyed by building id. */
  private readonly venueHoursById = new Map<string, VenueHours>();
  private readonly occupancyTracker = new OccupancyTracker();
  private readonly needConfig: NeedConfig;
  private readonly updateGate: CitizenUpdateGate | null;
  private readonly secondsPerDayValue: number;
  private readonly startHourValue: number;
  private readonly mapExtent: {
    readonly width: number;
    readonly depth: number;
  };

  private totalDecisions = 0;
  private staysCompleted = 0;
  private ticksRun = 0;
  private deferredUpdateCount = 0;
  private readonly decisionsByActivity = new Map<ActivityId, number>();
  private simTime = 0;

  constructor(options: CitySimulationOptions = {}) {
    const seed = options.seed ?? DEFAULT_SEED;
    const population = options.population ?? DEFAULT_POPULATION;
    const assembled = assembleCity({
      seed,
      population,
      definition: options.definition,
    });

    this.navGraph = assembled.navGraph;
    this.cityBuildings = assembled.buildings;
    this.citizens = assembled.citizens;
    this.mapExtent = assembled.generated.map;
    this.needConfig = DEFAULT_NEED_CONFIG;
    this.updateGate = options.updateGate ?? null;
    this.secondsPerDayValue = options.secondsPerDay ?? DEFAULT_SECONDS_PER_DAY;
    if (!(this.secondsPerDayValue > 0)) {
      throw new RangeError("secondsPerDay must be positive");
    }
    this.startHourValue =
      (((options.startHour ?? DEFAULT_START_HOUR) % 24) + 24) % 24;

    for (const building of assembled.buildings) {
      this.buildingById.set(building.entity.id, building.entity);
      this.districtKindById.set(building.entity.id, building.districtKind);
      const hours = venueHoursOf(building.entity);
      if (hours !== null) {
        this.venueHoursById.set(building.entity.id, hours);
      }
    }
    this.candidateViews = assembled.buildings.map((building) => ({
      id: building.entity.id,
      type: building.entity.type,
    }));
    this.districtAwareCandidates = assembled.buildings.map((building) => ({
      id: building.entity.id,
      districtKind: building.districtKind,
    }));

    this.runners = assembled.citizens.map((citizen) => {
      const runner: Runner = {
        citizen,
        appearanceSeed: readAppearanceSeed(citizen),
        personality: readPersonality(citizen),
        decisionRng: createRng(seed, `decisions-${citizen.id}`),
        phase: "idle",
        activityId: null,
        destinationId: null,
        decisionIndex: 0,
        cooldownUntil: 0,
        stayEndsAt: 0,
        reliefRates: null,
        travel: null,
        pendingSeconds: 0,
      };
      return runner;
    });
  }

  /** Current simulated time in seconds since construction. */
  get time(): number {
    return this.simTime;
  }

  /** Hour of day in [0, 24), derived deterministically from sim time. */
  get timeOfDay(): number {
    return normalizeHour(
      this.startHourValue + (this.simTime / this.secondsPerDayValue) * 24
    );
  }

  /** Map extent of the generated city, for scene scaling. */
  get mapSize(): { readonly width: number; readonly depth: number } {
    return this.mapExtent;
  }

  /** Length of one simulated day in seconds; visual clocks should match. */
  get secondsPerDay(): number {
    return this.secondsPerDayValue;
  }

  /** Hour of day the simulation started at, in [0, 24). */
  get startHour(): number {
    return this.startHourValue;
  }

  /** Occupancy truth: who is inside which building, and the full history. */
  get occupancy(): OccupancyTracker {
    return this.occupancyTracker;
  }

  /** Read-only runtime state of every citizen, in spawn order. */
  getCitizenStates(): readonly CitizenRuntimeState[] {
    return this.runners.map((runner) => ({
      citizen: runner.citizen,
      phase: runner.phase,
      activityId: runner.activityId,
      destinationId: runner.destinationId,
    }));
  }

  /** Copy of the aggregate decision counters. */
  getDecisionStats(): DecisionStats {
    return {
      totalDecisions: this.totalDecisions,
      byActivity: Object.fromEntries(this.decisionsByActivity),
      staysCompleted: this.staysCompleted,
    };
  }

  /** Number of citizen updates the gate deferred since construction. */
  get skippedUpdates(): number {
    return this.deferredUpdateCount;
  }

  /**
   * Advances the whole city by `dt` simulated seconds: needs accumulate for
   * everyone, then each citizen advances one step of their loop. Non-positive
   * or non-finite durations are ignored without changing any state.
   *
   * When an update gate was supplied at construction, citizens it declines
   * for this tick defer their work: the seconds accumulate and apply on
   * their next due tick. Without a gate every citizen runs every tick,
   * exactly as before the seam existed.
   */
  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) {
      return;
    }
    this.simTime += dt;
    this.ticksRun += 1;
    const hour = this.timeOfDay;

    for (const runner of this.runners) {
      if (
        this.updateGate !== null &&
        !this.updateGate(runner.citizen.id, this.ticksRun)
      ) {
        runner.pendingSeconds += dt;
        this.deferredUpdateCount += 1;
        continue;
      }
      // A gated citizen replays its deferred seconds together with the
      // current tick's, so slowing never silently drops simulated time.
      const effectiveDt = dt + runner.pendingSeconds;
      runner.pendingSeconds = 0;
      this.accumulate(runner, effectiveDt);
      switch (runner.phase) {
        case "idle":
          this.tryDecide(runner, hour);
          break;
        case "traveling":
          this.advanceTravel(runner, effectiveDt);
          break;
        case "inside":
          this.advanceStay(runner);
          break;
      }
    }
  }

  /** Accumulates needs, then applies the stay's relief while inside. */
  private accumulate(runner: Runner, dt: number): void {
    const needs = accumulateNeeds(
      runner.citizen.needs as Record<NeedKey, number>,
      dt,
      this.needConfig
    );
    const relief = runner.reliefRates;
    if (runner.phase === "inside" && relief !== null) {
      for (const key of NEED_KEYS) {
        const rate = relief[key];
        if (rate !== undefined) {
          needs[key] = Math.max(0, needs[key] - rate * dt);
        }
      }
    }
    (runner.citizen as unknown as MutableCitizenFields).needs = needs;
  }

  /** Decides and departs when the cooldown elapsed and a need bites. */
  private tryDecide(runner: Runner, hour: number): void {
    if (this.simTime < runner.cooldownUntil) {
      return;
    }
    let maxNeed = 0;
    for (const key of NEED_KEYS) {
      maxNeed = Math.max(maxNeed, runner.citizen.needs[key]);
    }
    if (maxNeed < DECISION_THRESHOLD) {
      // Nothing urgent yet: stay put until a need crosses the threshold.
      return;
    }

    const decision = decideActivity(this.buildContext(runner, hour));
    runner.decisionIndex += 1;
    this.totalDecisions += 1;
    this.decisionsByActivity.set(
      decision.activityId,
      (this.decisionsByActivity.get(decision.activityId) ?? 0) + 1
    );

    const activity = getActivity(decision.activityId);

    if (decision.destinationBuildingId === null) {
      // No venue can host the choice right now: reconsider after a cooldown.
      runner.cooldownUntil = this.simTime + this.cooldownFor(runner);
      return;
    }

    const destination = this.buildingById.get(decision.destinationBuildingId);
    if (destination === undefined) {
      runner.cooldownUntil = this.simTime + this.cooldownFor(runner);
      return;
    }

    const mutable = runner.citizen as unknown as MutableCitizenFields;
    // Committing to the trip is what pays for it, so an unaffordable choice
    // can never be followed by an unaffordable visit.
    mutable.money.amount -= activity.cost;
    mutable.currentActivity = activity.label;

    // Recovery alternates stay within venues that actually host the chosen
    // activity; district hours re-gate them live while the citizen walks.
    const hostingBuildings = this.cityBuildings
      .filter((building) =>
        activity.hostBuildingTypes.includes(building.entity.type)
      )
      .map((building) => building.entity);

    runner.travel = travelActivity(runner.citizen, {
      navGraph: this.navGraph,
      buildings: hostingBuildings,
      destinationId: destination.id,
      tracker: this.occupancyTracker,
      isAvailable: (building) => this.isVenueOpen(building.id),
      walkSpeed: CITY_WALK_SPEED,
    });
    runner.phase = "traveling";
    runner.activityId = decision.activityId;
    runner.destinationId = destination.id;
  }

  /** Builds the pure decision context for one idle citizen. */
  private buildContext(runner: Runner, hour: number): DecisionContext {
    return {
      needs: runner.citizen.needs as Record<NeedKey, number>,
      personality: runner.personality,
      homeBuildingId: runner.citizen.homeBuildingId,
      workBuildingId: runner.citizen.workBuildingId,
      money: runner.citizen.money.amount,
      candidates: this.candidateViews,
      seed: runner.appearanceSeed,
      decisionIndex: runner.decisionIndex,
      closedBuildingIds: [
        ...closedCandidateIds(this.districtAwareCandidates, hour),
        ...this.closedVenueIds(hour),
      ],
    };
  }

  /** Walks a traveler; arrival opens the stay, failure restarts the wait. */
  private advanceTravel(runner: Runner, dt: number): void {
    const travel = runner.travel;
    if (travel === null) {
      runner.phase = "idle";
      return;
    }

    travel.update(dt, this.simTime);

    if (travel.hasArrived) {
      const building = travel.destinationBuilding;
      const activityId = runner.activityId;
      if (building !== null && activityId !== null) {
        // Recovery can retarget a walk to an alternate venue; the stay must
        // open and close against the building the citizen actually reached,
        // or the occupancy record leaks open forever.
        runner.destinationId = building.id;
        this.occupancyTracker.enterBuilding(
          runner.citizen,
          building,
          this.simTime
        );
        runner.phase = "inside";
        runner.stayEndsAt = this.simTime + STAY_SECONDS[activityId];
        runner.reliefRates = reliefRatesFor(
          activityId,
          STAY_SECONDS[activityId]
        );
      } else {
        this.releaseTraveler(runner);
      }
      runner.travel = null;
      return;
    }

    if (travel.isTerminal) {
      // The destination stayed unreachable: give up this trip and retry on
      // the failure cooldown, so no citizen is ever stuck and a shut night
      // does not become a fail-decide loop.
      this.releaseTraveler(runner);
      runner.travel = null;
      runner.cooldownUntil =
        this.simTime +
        FAILURE_COOLDOWN_MIN_SECONDS +
        runner.decisionRng.nextFloat(0, FAILURE_COOLDOWN_SPAN_SECONDS);
    }
  }

  /** Ends a stay: exit at the north door, pay the work wage, cool down. */
  private advanceStay(runner: Runner): void {
    if (this.simTime < runner.stayEndsAt) {
      return;
    }
    const destinationId = runner.destinationId;
    const building =
      destinationId !== null ? this.buildingById.get(destinationId) : undefined;
    if (building !== undefined) {
      this.occupancyTracker.exitBuilding(
        runner.citizen,
        building,
        this.simTime
      );
      // Citizens surface at the exit door, mirroring the entry convention.
      (runner.citizen as unknown as MutableCitizenFields).position = {
        ...building.exitPoint,
      };
      if (runner.activityId === "work") {
        const mutable = runner.citizen as unknown as MutableCitizenFields;
        mutable.money.amount += WORK_WAGE;
      }
    }
    this.staysCompleted += 1;
    this.releaseTraveler(runner);
  }

  /** Returns a citizen to the idle phase with a fresh seeded cooldown. */
  private releaseTraveler(runner: Runner): void {
    runner.phase = "idle";
    runner.activityId = null;
    runner.destinationId = null;
    runner.reliefRates = null;
    runner.travel = null;
    runner.stayEndsAt = 0;
    runner.cooldownUntil = this.simTime + this.cooldownFor(runner);
    (runner.citizen as unknown as MutableCitizenFields).currentActivity = null;
  }

  /** True when the building takes visitors now: its district is open and,
   * for venues that publish operating hours (ferris wheel, zoo), those
   * hours cover the current hour. */
  private isVenueOpen(buildingId: string): boolean {
    const kind = this.districtKindById.get(buildingId);
    if (kind !== undefined && !isOpenAt(kind, this.timeOfDay)) {
      return false;
    }
    const hours = this.venueHoursById.get(buildingId);
    return hours === undefined || isVenueOpenAt(hours, this.timeOfDay);
  }

  /** Ids of the venues whose own operating hours exclude `hour`.
   * Insertion order makes the list deterministic across runs. */
  private closedVenueIds(hour: number): readonly string[] {
    const closed: string[] = [];
    for (const [id, hours] of this.venueHoursById) {
      if (!isVenueOpenAt(hours, hour)) {
        closed.push(id);
      }
    }
    return closed;
  }

  /** Next cooldown length, drawn from the citizen's seeded stream. */
  private cooldownFor(runner: Runner): number {
    return (
      COOLDOWN_MIN_SECONDS +
      runner.decisionRng.nextFloat(0, COOLDOWN_SPAN_SECONDS)
    );
  }
}

/**
 * Per-second relief rates for one activity: the catalog relief split evenly
 * across the stay, so completing the stay relieves exactly the documented
 * amount of each need.
 */
function reliefRatesFor(
  activityId: ActivityId,
  staySeconds: number
): Partial<Record<NeedKey, number>> {
  const activity = getActivity(activityId);
  const rates: Partial<Record<NeedKey, number>> = {};
  for (const key of NEED_KEYS) {
    const relief = activity.relieves[key];
    if (relief !== undefined) {
      rates[key] = relief / staySeconds;
    }
  }
  return rates;
}
