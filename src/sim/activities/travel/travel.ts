import type { Building, Citizen, Position } from "../../../core/types/index.js";
import type { NavGraph } from "../../../nav/types.js";
import {
  clearPathCache,
  findNearestNode,
  findPath,
} from "../../../nav/pathfinding.js";
import { resetMovement, updateCitizenMovement } from "../../movement.js";
import type { OccupancyTracker } from "../../occupancy.js";

/**
 * Distance (world units) within which a citizen counts as having reached
 * the destination's entry point. Movement snaps to graph nodes, so arrival
 * is exact in well-connected graphs; the threshold absorbs overshoot between
 * ticks where a node position differs slightly from the entry point.
 */
const ARRIVAL_THRESHOLD = 0.75;

/**
 * Default bound on recovery attempts. Every recovery consumes one attempt,
 * so an activity whose destination keeps failing still reaches the terminal
 * "failed" phase after this many recoveries and never walks forever.
 */
export const DEFAULT_MAX_RECOVERY_ATTEMPTS = 8;

/** Lifecycle phases of a travel-to-building activity. */
export type TravelPhase = "walking" | "arrived" | "failed";

/**
 * Why navigation failed. Reasons about the destination ("closed", "full",
 * "unreachable", "route-blocked") trigger a recovery attempt. Reasons
 * about the end of recovery ("destination-unresolved",
 * "no-alternative-destination", "recovery-attempts-exhausted") are terminal
 * and put the activity in the "failed" phase.
 */
export type TravelFailureReason =
  | "destination-unresolved"
  | "closed"
  | "full"
  | "unreachable"
  | "route-blocked"
  | "no-alternative-destination"
  | "recovery-attempts-exhausted";

/** Dependencies injected so the activity stays testable and graph-agnostic. */
export interface TravelActivityDeps {
  /** Navigation graph the citizen walks on. */
  readonly navGraph: NavGraph;

  /**
   * Buildings available as destinations. The chosen destination is resolved
   * from these by `destinationId`; the others serve as recovery alternates.
   */
  readonly buildings: readonly Building[];

  /** Id of the building the citizen is walking to. */
  readonly destinationId: string;

  /**
   * Occupancy tracker used for the full-destination check. Without a
   * tracker — or when the destination's capacity is 0 — the destination is
   * never considered full.
   */
  readonly tracker?: OccupancyTracker;

  /**
   * Availability hook for the closed-destination check. Without a hook,
   * every building is considered open.
   */
  readonly isAvailable?: (building: Building) => boolean;

  /** Walk speed in world units per second; defaults to the movement speed. */
  readonly walkSpeed?: number;

  /**
   * Maximum number of recovery attempts before the activity gives up;
   * defaults to DEFAULT_MAX_RECOVERY_ATTEMPTS.
   */
  readonly maxRecoveryAttempts?: number;
}

/**
 * A citizen walking to a chosen destination building. Advance the activity
 * from the tick loop with `update`; it always ends in a terminal phase —
 * "arrived" or "failed" — so a citizen is never left permanently stuck.
 *
 * The citizen walks the navigation graph to the destination's entry node
 * (the same convention as the enter-building activity). While walking, the
 * destination is re-checked every tick: a destination reported closed or
 * full, a missing path, or a walk that makes no progress triggers a
 * recovery — a re-route toward the same destination when the route merely
 * needs recomputing, otherwise a switch to an alternate candidate that is
 * open, not full, and reachable. Recovery attempts are bounded, so even a
 * world where every candidate fails ends in the terminal "failed" phase
 * with the citizen staying put.
 *
 * The activity at the destination is out of scope: travel records no
 * occupancy entry or exit; it ends at the door.
 */
export class TravelActivity {
  private phase: TravelPhase;
  private destination: Building | null;
  private entryNodeId: string | null;
  private readonly maxRecoveryAttempts: number;
  private readonly triedDestinationIds = new Set<string>();
  private recoveryAttemptCount = 0;
  private terminalFailure: TravelFailureReason | null = null;
  private lastRecovery: TravelFailureReason | null = null;
  private arrivedAt: number | null = null;
  private readonly mutableCitizen: { position: Citizen["position"] };

  constructor(
    private readonly citizen: Citizen,
    private readonly deps: TravelActivityDeps
  ) {
    // The Citizen interface has readonly fields, so position updates cast
    // to the same mutable internal representation the movement system uses.
    this.mutableCitizen = citizen as { position: Citizen["position"] };
    this.maxRecoveryAttempts =
      deps.maxRecoveryAttempts ?? DEFAULT_MAX_RECOVERY_ATTEMPTS;

    this.destination =
      deps.buildings.find((building) => building.id === deps.destinationId) ??
      null;
    this.entryNodeId =
      this.destination !== null
        ? findNearestNode(deps.navGraph, this.destination.entryPoint)
        : null;

    if (this.destination === null) {
      this.phase = "failed";
      this.terminalFailure = "destination-unresolved";
      return;
    }

    this.phase = "walking";
    // Start from a clean route so the walk targets this destination's entry.
    resetMovement(citizen);
    if (!this.isReachable(this.destination)) {
      this.recover("unreachable");
    }
  }

  /** Current lifecycle phase. */
  get currentPhase(): TravelPhase {
    return this.phase;
  }

  /** The destination the citizen is currently walking to, if any. */
  get destinationBuilding(): Building | null {
    return this.destination;
  }

  /** True once the citizen has reached the destination's entry point. */
  get hasArrived(): boolean {
    return this.phase === "arrived";
  }

  /** True when the activity can make no further progress on its own. */
  get isTerminal(): boolean {
    return this.phase !== "walking";
  }

  /** Terminal failure reason, or null when the activity did not fail. */
  get failureReason(): TravelFailureReason | null {
    return this.terminalFailure;
  }

  /** Reason behind the most recent recovery attempt, for inspection. */
  get lastRecoveryReason(): TravelFailureReason | null {
    return this.lastRecovery;
  }

  /** Number of recovery attempts consumed so far. */
  get recoveryAttempts(): number {
    return this.recoveryAttemptCount;
  }

  /** Simulation time of the arrival tick, or null before arrival. */
  get arrivalTime(): number | null {
    return this.arrivedAt;
  }

  /**
   * Advances the activity by `dt` seconds at simulation time `time`.
   *
   * While walking, re-checks the destination (closed, full), moves the
   * citizen along the graph toward the entry node, and detects arrival by
   * distance to the entry point. A walk that makes no progress is treated
   * as a blocked route and triggers recovery. In terminal phases the
   * citizen stays put and nothing happens.
   */
  update(dt: number, time: number): void {
    if (this.phase !== "walking") {
      return;
    }

    const destination = this.destination;
    if (destination === null) {
      this.fail("destination-unresolved");
      return;
    }

    if (!this.isAvailable(destination)) {
      this.recover("closed");
      return;
    }
    if (this.isFull(destination)) {
      this.recover("full");
      return;
    }

    const previousPosition = { ...this.mutableCitizen.position };

    if (this.entryNodeId !== null) {
      updateCitizenMovement(
        this.citizen,
        this.deps.navGraph,
        dt,
        this.entryNodeId,
        this.deps.walkSpeed
      );
    }

    if (this.distanceTo(destination.entryPoint) <= ARRIVAL_THRESHOLD) {
      // Arrival means standing at the door: snap to the entry point so the
      // citizen's position is exact for renderer and queries.
      this.mutableCitizen.position = { ...destination.entryPoint };
      this.phase = "arrived";
      this.arrivedAt = time;
      return;
    }

    if (
      dt > 0 &&
      this.positionsEqual(previousPosition, this.mutableCitizen.position)
    ) {
      // The walk made no progress: the route is missing or broken. Recover
      // instead of standing still forever.
      this.recover("route-blocked");
    }
  }

  /**
   * Points the activity at a different destination (a route change): the
   * walk restarts toward the new destination's entry point. Returns false
   * when the id does not resolve to a known building. Retargeting from a
   * terminal phase restarts the activity as "walking" with a fresh recovery
   * budget.
   */
  retarget(destinationId: string): boolean {
    const building = this.deps.buildings.find(
      (candidate) => candidate.id === destinationId
    );
    if (building === undefined) {
      return false;
    }

    this.phase = "walking";
    this.terminalFailure = null;
    this.lastRecovery = null;
    this.arrivedAt = null;
    this.recoveryAttemptCount = 0;
    this.triedDestinationIds.clear();
    this.setDestination(building);
    return true;
  }

  /**
   * Recovery: consume one attempt, then re-route toward the current
   * destination when the route merely needs recomputing, otherwise switch
   * to an alternate candidate. When no alternate remains or the attempt
   * bound is hit, fail terminally so the citizen stays put instead of
   * looping forever.
   */
  private recover(reason: TravelFailureReason): void {
    this.lastRecovery = reason;
    this.recoveryAttemptCount += 1;

    if (this.recoveryAttemptCount > this.maxRecoveryAttempts) {
      this.fail("recovery-attempts-exhausted");
      return;
    }

    if (
      reason === "route-blocked" &&
      this.destination !== null &&
      this.reroute()
    ) {
      return;
    }

    if (this.destination !== null) {
      this.triedDestinationIds.add(this.destination.id);
    }

    // A graph edit can make cached paths stale; recovery recomputes from
    // the current graph instead of trusting a cached null result.
    clearPathCache();
    const alternate = this.pickAlternateDestination();
    if (alternate === null) {
      this.fail("no-alternative-destination");
      return;
    }
    this.setDestination(alternate);
  }

  /**
   * Recomputes the walk toward the current destination from scratch.
   * Returns true when the destination is reachable again on the current
   * graph.
   */
  private reroute(): boolean {
    clearPathCache();
    resetMovement(this.citizen);
    return this.destination !== null && this.isReachable(this.destination);
  }

  private setDestination(building: Building): void {
    this.destination = building;
    this.entryNodeId = findNearestNode(this.deps.navGraph, building.entryPoint);
    resetMovement(this.citizen);
    if (!this.isReachable(building)) {
      // Defensive: alternate candidates are reachability-filtered, so this
      // only fires when the graph changed underneath the activity.
      this.fail("unreachable");
      return;
    }
    this.phase = "walking";
  }

  /**
   * True when the walk to `building` can make progress: the citizen is at
   * the door, or a graph path connects their nearest node to the building's
   * entry node. A citizen standing on the entry node while outside the
   * arrival threshold is not reachable — the route has zero length and the
   * walk cannot advance.
   */
  private isReachable(building: Building): boolean {
    if (this.distanceTo(building.entryPoint) <= ARRIVAL_THRESHOLD) {
      return true;
    }
    const entryNodeId = findNearestNode(
      this.deps.navGraph,
      building.entryPoint
    );
    if (entryNodeId === null) {
      return false;
    }
    const startNodeId = findNearestNode(
      this.deps.navGraph,
      this.mutableCitizen.position
    );
    if (startNodeId === null || startNodeId === entryNodeId) {
      return false;
    }
    return findPath(this.deps.navGraph, startNodeId, entryNodeId) !== null;
  }

  /**
   * First building that can serve as a recovery destination: not the
   * current one, not already failed, open, not full, and reachable.
   */
  private pickAlternateDestination(): Building | null {
    for (const building of this.deps.buildings) {
      if (this.destination !== null && building.id === this.destination.id) {
        continue;
      }
      if (this.triedDestinationIds.has(building.id)) {
        continue;
      }
      if (!this.isAvailable(building) || this.isFull(building)) {
        continue;
      }
      const entryNodeId = findNearestNode(
        this.deps.navGraph,
        building.entryPoint
      );
      if (entryNodeId === null) {
        continue;
      }
      if (!this.isReachableFrom(building, entryNodeId)) {
        continue;
      }
      return building;
    }
    return null;
  }

  /** Reachability of `building` given its resolved entry node. */
  private isReachableFrom(building: Building, entryNodeId: string): boolean {
    if (this.distanceTo(building.entryPoint) <= ARRIVAL_THRESHOLD) {
      return true;
    }
    const startNodeId = findNearestNode(
      this.deps.navGraph,
      this.mutableCitizen.position
    );
    if (startNodeId === null || startNodeId === entryNodeId) {
      return false;
    }
    return findPath(this.deps.navGraph, startNodeId, entryNodeId) !== null;
  }

  private isAvailable(building: Building): boolean {
    return this.deps.isAvailable === undefined
      ? true
      : this.deps.isAvailable(building);
  }

  private isFull(building: Building): boolean {
    if (this.deps.tracker === undefined || building.capacity <= 0) {
      return false;
    }
    return this.deps.tracker.occupancyCount(building) >= building.capacity;
  }

  private fail(reason: TravelFailureReason): void {
    this.phase = "failed";
    this.terminalFailure = reason;
  }

  private distanceTo(point: Position): number {
    const pos = this.mutableCitizen.position;
    const dx = pos.x - point.x;
    const dy = pos.y - point.y;
    const dz = pos.z - point.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  private positionsEqual(a: Position, b: Position): boolean {
    return a.x === b.x && a.y === b.y && a.z === b.z;
  }
}

/** Convenience factory matching the activity's `travelActivity` name. */
export function travelActivity(
  citizen: Citizen,
  deps: TravelActivityDeps
): TravelActivity {
  return new TravelActivity(citizen, deps);
}
