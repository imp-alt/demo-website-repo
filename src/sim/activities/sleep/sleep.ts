import type { Building, Citizen } from "../../../core/types/index.js";
import type { NavGraph } from "../../../nav/types.js";
import { findNearestNode } from "../../../nav/pathfinding.js";
import { resetMovement, updateCitizenMovement } from "../../movement.js";
import type { OccupancyTracker } from "../../occupancy.js";

/**
 * Distance (world units) within which a citizen counts as having reached
 * the home's entry point. Movement snaps to graph nodes, so arrival is
 * exact in well-connected graphs; the threshold absorbs overshoot between
 * ticks where a node position differs slightly from the entry point.
 */
const ARRIVAL_THRESHOLD = 0.75;

/** Lifecycle of a sleep activity. */
export type SleepPhase = "walking-to-home" | "sleeping" | "awake";

/**
 * The sleep schedule, in hours of day [0, 24). Night is the half-open
 * window [nightStartHour, wakeHour), which may wrap across midnight
 * (22:00 to 06:00 is the default).
 */
export interface SleepSchedule {
  /** Hour of day when night begins and citizens head home. */
  readonly nightStartHour: number;
  /** Hour of day when citizens wake and leave home. */
  readonly wakeHour: number;
}

/** Default schedule: night from 22:00, wake at 06:00. */
export const DEFAULT_SLEEP_SCHEDULE: SleepSchedule = {
  nightStartHour: 22,
  wakeHour: 6,
};

/**
 * Default energy-need recovery while sleeping, in need units per
 * simulated second. A citizen at full urgency (1.0) recovers within
 * 60 simulated seconds; the value is tunable and the activity depends
 * only on the shape (rate + clamping), not on any particular number.
 */
export const DEFAULT_ENERGY_RECOVERY_RATE = 1 / 60;

/** Dependencies injected so the activity stays testable and graph-agnostic. */
export interface SleepActivityDeps {
  /** Navigation graph the citizen walks on. */
  readonly navGraph: NavGraph;

  /** Occupancy tracker that receives the entry and exit records. */
  readonly tracker: OccupancyTracker;

  /** All buildings in the world; the home is resolved from these. */
  readonly buildings: readonly Building[];

  /** Sleep schedule; defaults to 22:00–06:00. */
  readonly schedule?: SleepSchedule;

  /** Energy need units recovered per simulated second while sleeping. */
  readonly energyRecoveryRate?: number;

  /** Walk speed in world units per second; defaults to the movement speed. */
  readonly walkSpeed?: number;
}

/** Normalises an hour of day into [0, 24). */
export function normalizeHour(hour: number): number {
  return ((hour % 24) + 24) % 24;
}

/**
 * True when the hour falls inside the night (sleep) window. The window
 * is half-open: the wake hour itself is no longer night.
 */
export function isNightHour(
  hour: number,
  schedule: SleepSchedule = DEFAULT_SLEEP_SCHEDULE
): boolean {
  const h = normalizeHour(hour);
  const start = normalizeHour(schedule.nightStartHour);
  const wake = normalizeHour(schedule.wakeHour);
  if (start === wake) {
    return false;
  }
  return start < wake ? h >= start && h < wake : h >= start || h < wake;
}

/**
 * True when the hour falls inside the morning (awake) window — the
 * complement of the night window: from the wake hour until night starts
 * again.
 */
export function isMorningHour(
  hour: number,
  schedule: SleepSchedule = DEFAULT_SLEEP_SCHEDULE
): boolean {
  const h = normalizeHour(hour);
  const start = normalizeHour(schedule.nightStartHour);
  const wake = normalizeHour(schedule.wakeHour);
  if (start === wake) {
    return true;
  }
  return start < wake ? h < start || h >= wake : h >= wake && h < start;
}

/**
 * Resolves the citizen's home: the residential building whose id matches
 * the citizen's homeBuildingId. Returns null when the citizen has no home
 * or the id does not resolve to a residential building.
 */
function resolveHome(
  citizen: Citizen,
  buildings: readonly Building[]
): Building | null {
  if (citizen.homeBuildingId === null) {
    return null;
  }
  return (
    buildings.find(
      (building) =>
        building.id === citizen.homeBuildingId &&
        building.type === "residential"
    ) ?? null
  );
}

/**
 * A citizen walking to their home at night, sleeping there while their
 * energy need restores, and waking at the home's exit point in the
 * morning. Advance the activity from the tick loop with `update`; the
 * caller supplies the current hour of day.
 *
 * The citizen walks the navigation graph to the home's entry point (the
 * same convention as the enter-building activity): on arrival the citizen
 * is recorded as occupied and stops moving; on waking the citizen is
 * placed at the home's exit point and the exit is recorded. Occupancy
 * state lives in the tracker, never on the frozen Citizen object.
 *
 * A citizen without a home is inert: no movement, no occupancy, and no
 * energy change. Daytime updates are inert too — walking only begins at
 * night, and sleeping only restores energy at night.
 */
export class SleepActivity {
  private phase: SleepPhase;
  private readonly home: Building | null;
  private readonly homeEntryNodeId: string | null;
  private readonly schedule: SleepSchedule;
  private readonly recoveryRate: number;
  private readonly mutableCitizen: {
    position: Citizen["position"];
    needs: Record<string, number>;
  };

  constructor(
    private readonly citizen: Citizen,
    private readonly deps: SleepActivityDeps
  ) {
    this.home = resolveHome(citizen, deps.buildings);
    this.phase = this.home === null ? "awake" : "walking-to-home";
    this.homeEntryNodeId =
      this.home !== null
        ? findNearestNode(deps.navGraph, this.home.entryPoint)
        : null;
    this.schedule = deps.schedule ?? DEFAULT_SLEEP_SCHEDULE;
    this.recoveryRate = deps.energyRecoveryRate ?? DEFAULT_ENERGY_RECOVERY_RATE;

    // The Citizen interface has readonly fields, so position and needs
    // updates cast to the same mutable internal representation the
    // movement and needs systems use.
    this.mutableCitizen = citizen as {
      position: Citizen["position"];
      needs: Record<string, number>;
    };

    // Start from a clean route so the walk targets this home's entry.
    if (this.home !== null) {
      resetMovement(citizen);
    }
  }

  /** Current lifecycle phase. */
  get currentPhase(): SleepPhase {
    return this.phase;
  }

  /** True while the citizen is asleep inside their home. */
  get isSleeping(): boolean {
    return this.phase === "sleeping";
  }

  /** The resolved home building, or null for a citizen without a home. */
  get homeBuilding(): Building | null {
    return this.home;
  }

  /**
   * Advances the activity by `dt` seconds at simulation time `time`,
   * under an hour of day `hourOfDay` in [0, 24).
   *
   * While walking to home (at night), moves the citizen along the graph
   * toward the home's entry node and records entry on arrival. While
   * sleeping (at night), restores the citizen's energy need at the
   * configured rate, clamped at 0. When the morning hour arrives while
   * sleeping, the citizen wakes: they are placed at the home's exit point
   * and the exit is recorded. Daytime updates do nothing.
   */
  update(dt: number, time: number, hourOfDay: number): void {
    const home = this.home;
    if (home === null) {
      return;
    }

    if (this.phase === "walking-to-home") {
      if (!isNightHour(hourOfDay, this.schedule)) {
        return;
      }
      if (this.homeEntryNodeId !== null) {
        updateCitizenMovement(
          this.citizen,
          this.deps.navGraph,
          dt,
          this.homeEntryNodeId,
          this.deps.walkSpeed
        );
      }
      if (this.distanceToEntry(home) <= ARRIVAL_THRESHOLD) {
        // Entering means standing at the door: snap to the entry point so
        // the occupied citizen's position is exact for renderer and queries.
        this.mutableCitizen.position = { ...home.entryPoint };
        this.deps.tracker.enterBuilding(this.citizen, home, time);
        this.phase = "sleeping";
      }
      return;
    }

    if (this.phase === "sleeping") {
      if (isMorningHour(hourOfDay, this.schedule)) {
        this.wake(home, time);
        return;
      }
      const needs = this.mutableCitizen.needs;
      const energy = needs.energy ?? 0;
      needs.energy = Math.max(0, energy - this.recoveryRate * dt);
    }
  }

  private wake(home: Building, time: number): void {
    this.mutableCitizen.position = { ...home.exitPoint };
    this.deps.tracker.exitBuilding(this.citizen, home, time);
    this.phase = "awake";
  }

  private distanceToEntry(home: Building): number {
    const entry = home.entryPoint;
    const pos = this.mutableCitizen.position;
    const dx = pos.x - entry.x;
    const dy = pos.y - entry.y;
    const dz = pos.z - entry.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
}

/** Convenience factory matching the activity's `sleepActivity` name. */
export function sleepActivity(
  citizen: Citizen,
  deps: SleepActivityDeps
): SleepActivity {
  return new SleepActivity(citizen, deps);
}
