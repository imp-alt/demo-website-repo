import type { Building, Citizen } from "../../../core/types/index.js";
import type { NavGraph } from "../../../nav/types.js";
import { findNearestNode } from "../../../nav/pathfinding.js";
import { type IncomePayment, payIncome } from "../../economy/finance/index.js";
import { resetMovement, updateCitizenMovement } from "../../movement.js";
import type { OccupancyTracker } from "../../occupancy.js";

/**
 * Distance (world units) within which a citizen counts as having reached
 * a destination's entry point. Movement snaps to graph nodes, so arrival
 * is exact in well-connected graphs; the threshold absorbs overshoot
 * between ticks where a node position differs slightly from the entry
 * point.
 */
const ARRIVAL_THRESHOLD = 0.75;

/** Lifecycle of a work activity. */
export type WorkPhase =
  "walking-to-work" | "working" | "returning-home" | "arrived-home" | "idle";

/**
 * The work schedule, in hours of day [0, 24). The work day is the
 * half-open window [startHour, endHour); a window that wraps across
 * midnight (startHour after endHour) is supported, mirroring the sleep
 * schedule convention.
 */
export interface WorkSchedule {
  /** Hour of day when the work day begins. */
  readonly startHour: number;
  /** Hour of day when the work day ends. */
  readonly endHour: number;
}

/** Default schedule: work from 09:00 until 17:00. */
export const DEFAULT_WORK_SCHEDULE: WorkSchedule = {
  startHour: 9,
  endHour: 17,
};

/** Normalises an hour of day into [0, 24). */
function normalizeHour(hour: number): number {
  return ((hour % 24) + 24) % 24;
}

/**
 * True when the hour falls inside the work window. The window is
 * half-open: the end hour itself is no longer work. An empty window
 * (start equals end) contains no hours.
 */
export function isWorkHour(
  hour: number,
  schedule: WorkSchedule = DEFAULT_WORK_SCHEDULE
): boolean {
  const h = normalizeHour(hour);
  const start = normalizeHour(schedule.startHour);
  const end = normalizeHour(schedule.endHour);
  if (start === end) {
    return false;
  }
  return start < end ? h >= start && h < end : h >= start || h < end;
}

/**
 * Resolves the citizen's workplace: the building whose id matches the
 * citizen's workBuildingId. The assignment is authoritative — offices are
 * commercial and factories industrial, so no building type gates the
 * resolution. Returns null when the citizen has no workplace or the id
 * does not resolve to a known building.
 */
function resolveWorkplace(
  citizen: Citizen,
  buildings: readonly Building[]
): Building | null {
  if (citizen.workBuildingId === null) {
    return null;
  }
  return (
    buildings.find((building) => building.id === citizen.workBuildingId) ?? null
  );
}

/**
 * Resolves the citizen's home the same way, for the return leg. Returns
 * null when the citizen has no home; the work activity still commutes
 * and works, and ends the work day at the workplace exit point.
 */
function resolveHome(
  citizen: Citizen,
  buildings: readonly Building[]
): Building | null {
  if (citizen.homeBuildingId === null) {
    return null;
  }
  return (
    buildings.find((building) => building.id === citizen.homeBuildingId) ?? null
  );
}

/** Dependencies injected so the activity stays testable and graph-agnostic. */
export interface WorkActivityDeps {
  /** Navigation graph the citizen walks on. */
  readonly navGraph: NavGraph;

  /** Occupancy tracker that receives the workplace entry and exit records. */
  readonly tracker: OccupancyTracker;

  /** All buildings in the world; workplace and home are resolved from these. */
  readonly buildings: readonly Building[];

  /** Work schedule; defaults to 09:00–17:00. */
  readonly schedule?: WorkSchedule;

  /**
   * The wage paid when the work day completes, from the employer named
   * in the payment. When absent the work day pays nothing.
   */
  readonly wage?: IncomePayment;

  /** Walk speed in world units per second; defaults to the movement speed. */
  readonly walkSpeed?: number;
}

/**
 * A citizen walking to their workplace at the start of the work day,
 * working there until the work day ends, and walking home afterwards.
 * Advance the activity from the tick loop with `update`; the caller
 * supplies the current hour of day.
 *
 * The citizen walks the navigation graph to the workplace's entry point
 * (the same convention as the sleep activity): on arrival the citizen is
 * recorded as occupied and stops moving; at the end hour the citizen is
 * placed at the workplace's exit point and the exit is recorded, then
 * walks to their home and ends in the terminal "arrived-home" phase at
 * the home's entry point. The return leg records no home occupancy — it
 * ends at the door, like the travel activity — so home occupancy stays
 * the sleep activity's alone. Occupancy state lives in the tracker,
 * never on the frozen Citizen object.
 *
 * The walk toward work advances only during work hours: a commute
 * interrupted by the end hour waits where it stands until the next work
 * window opens. The return walk is not hour-gated — it begins the moment
 * the work day ends.
 *
 * A citizen without a workplace is inert: no movement, no occupancy, and
 * the "idle" phase. A citizen with a workplace but no home works a full
 * day and ends it at the workplace exit point in the "idle" phase.
 */
export class WorkActivity {
  private phase: WorkPhase;
  private readonly workplace: Building | null;
  private readonly workplaceEntryNodeId: string | null;
  private readonly home: Building | null;
  private readonly homeEntryNodeId: string | null;
  private readonly schedule: WorkSchedule;
  private readonly mutableCitizen: { position: Citizen["position"] };

  constructor(
    private readonly citizen: Citizen,
    private readonly deps: WorkActivityDeps
  ) {
    this.workplace = resolveWorkplace(citizen, deps.buildings);
    this.home = resolveHome(citizen, deps.buildings);
    this.phase = this.workplace === null ? "idle" : "walking-to-work";
    this.workplaceEntryNodeId =
      this.workplace !== null
        ? findNearestNode(deps.navGraph, this.workplace.entryPoint)
        : null;
    this.homeEntryNodeId =
      this.home !== null
        ? findNearestNode(deps.navGraph, this.home.entryPoint)
        : null;
    this.schedule = deps.schedule ?? DEFAULT_WORK_SCHEDULE;

    // The Citizen interface has readonly fields, so position updates cast
    // to the same mutable internal representation the movement system uses.
    this.mutableCitizen = citizen as { position: Citizen["position"] };

    // Start from a clean route so the walk targets this workplace's entry.
    if (this.workplace !== null) {
      resetMovement(citizen);
    }
  }

  /** Current lifecycle phase. */
  get currentPhase(): WorkPhase {
    return this.phase;
  }

  /** True while the citizen is working inside their workplace. */
  get isWorking(): boolean {
    return this.phase === "working";
  }

  /** True when the activity can make no further progress on its own. */
  get isTerminal(): boolean {
    return this.phase === "arrived-home" || this.phase === "idle";
  }

  /** The resolved workplace building, or null without a workplace. */
  get workplaceBuilding(): Building | null {
    return this.workplace;
  }

  /**
   * Advances the activity by `dt` seconds at simulation time `time`,
   * under an hour of day `hourOfDay` in [0, 24).
   *
   * While walking to work during work hours, moves the citizen along the
   * graph toward the workplace's entry node and records entry on arrival.
   * Outside work hours the walk waits. When the end hour arrives while
   * working, the citizen leaves: they are placed at the workplace's exit
   * point, the exit is recorded, and they walk home — or, without a
   * home, the activity ends at the workplace exit. Terminal phases are
   * inert.
   */
  update(dt: number, time: number, hourOfDay: number): void {
    const workplace = this.workplace;
    if (workplace === null) {
      return;
    }

    if (this.phase === "walking-to-work") {
      if (!isWorkHour(hourOfDay, this.schedule)) {
        return;
      }
      if (this.workplaceEntryNodeId !== null) {
        updateCitizenMovement(
          this.citizen,
          this.deps.navGraph,
          dt,
          this.workplaceEntryNodeId,
          this.deps.walkSpeed
        );
      }
      if (this.distanceTo(workplace.entryPoint) <= ARRIVAL_THRESHOLD) {
        // Entering means standing at the door: snap to the entry point so
        // the occupied citizen's position is exact for renderer and queries.
        this.mutableCitizen.position = { ...workplace.entryPoint };
        this.deps.tracker.enterBuilding(this.citizen, workplace, time);
        this.phase = "working";
      }
      return;
    }

    if (this.phase === "working") {
      if (isWorkHour(hourOfDay, this.schedule)) {
        return;
      }
      this.endWorkDay(workplace, time);
      return;
    }

    if (this.phase === "returning-home") {
      // The return walk is not hour-gated: the citizen heads home the
      // moment the work day ends.
      if (this.homeEntryNodeId !== null) {
        updateCitizenMovement(
          this.citizen,
          this.deps.navGraph,
          dt,
          this.homeEntryNodeId,
          this.deps.walkSpeed
        );
      }
      const home = this.home;
      if (
        home !== null &&
        this.distanceTo(home.entryPoint) <= ARRIVAL_THRESHOLD
      ) {
        this.mutableCitizen.position = { ...home.entryPoint };
        this.phase = "arrived-home";
      }
    }
  }

  /**
   * Ends the work day: close the workplace record, place the citizen at
   * the workplace's exit point, then start the walk home — or end the
   * activity at the exit when the citizen has no home.
   */
  private endWorkDay(workplace: Building, time: number): void {
    this.mutableCitizen.position = { ...workplace.exitPoint };
    this.deps.tracker.exitBuilding(this.citizen, workplace, time);

    const wage = this.deps.wage;
    if (wage !== undefined) {
      payIncome(this.citizen, wage);
    }

    if (this.home === null) {
      this.phase = "idle";
      return;
    }

    this.phase = "returning-home";
    // Start a clean route for the walk home; the work route is finished.
    resetMovement(this.citizen);
  }

  private distanceTo(point: { x: number; y: number; z: number }): number {
    const pos = this.mutableCitizen.position;
    const dx = pos.x - point.x;
    const dy = pos.y - point.y;
    const dz = pos.z - point.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
}

/** Convenience factory matching the activity's `workActivity` name. */
export function workActivity(
  citizen: Citizen,
  deps: WorkActivityDeps
): WorkActivity {
  return new WorkActivity(citizen, deps);
}
