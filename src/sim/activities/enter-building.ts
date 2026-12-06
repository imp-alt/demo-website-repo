import type { Building, Citizen } from "../../core/types/index.js";
import type { NavGraph } from "../../nav/types.js";
import { findNearestNode } from "../../nav/pathfinding.js";
import { resetMovement, updateCitizenMovement } from "../movement.js";
import type { OccupancyTracker } from "../occupancy.js";

/**
 * Distance (world units) within which a citizen counts as having reached
 * the building's entry point. Movement snaps to graph nodes, so arrival is
 * exact in well-connected graphs; the threshold absorbs overshoot between
 * ticks where a node position differs slightly from the entry point.
 */
const ARRIVAL_THRESHOLD = 0.75;

/** Lifecycle of an enter-building activity. */
export type EnterBuildingPhase = "approaching" | "inside" | "exited";

/** Dependencies injected so the activity stays testable and graph-agnostic. */
export interface EnterBuildingActivityDeps {
  /** Navigation graph the citizen walks on. */
  readonly navGraph: NavGraph;

  /** Occupancy tracker that receives the entry and exit records. */
  readonly tracker: OccupancyTracker;

  /** Walk speed in world units per second; defaults to the movement speed. */
  readonly walkSpeed?: number;
}

/**
 * A citizen walking to a building, entering it, and (on finish) emerging
 * from it. Advance the activity from the tick loop with `update`; call
 * `finish` when the stay should end.
 *
 * The citizen walks the navigation graph to the node nearest the building's
 * entry point. Arrival is detected by distance to the entry point, because
 * the frozen movement system reports no arrival status. On arrival the
 * citizen is recorded as occupied and stops moving; on finish the citizen is
 * placed at the building's exit point (virtual occupancy: no interior walk)
 * and the exit is recorded.
 *
 * Occupancy state lives in the tracker, never on the frozen Citizen object.
 */
export class EnterBuildingActivity {
  private phase: EnterBuildingPhase = "approaching";
  private readonly entryNodeId: string | null;
  private readonly mutableCitizen: { position: Citizen["position"] };

  constructor(
    private readonly citizen: Citizen,
    private readonly building: Building,
    private readonly deps: EnterBuildingActivityDeps
  ) {
    this.entryNodeId = findNearestNode(deps.navGraph, building.entryPoint);

    // The Citizen interface has readonly fields, so position updates cast to
    // the same mutable internal representation the movement system uses.
    this.mutableCitizen = citizen as { position: Citizen["position"] };

    // Start from a clean route so the walk targets this building's entry.
    resetMovement(citizen);
  }

  /** Current lifecycle phase. */
  get currentPhase(): EnterBuildingPhase {
    return this.phase;
  }

  /** True while the citizen is inside the building. */
  get isInside(): boolean {
    return this.phase === "inside";
  }

  /**
   * Advances the activity by `dt` seconds at simulation time `time`.
   *
   * While approaching, moves the citizen along the graph toward the entry
   * node and records entry when the citizen arrives. While inside or after
   * finishing, the citizen stays put and nothing is recorded.
   */
  update(dt: number, time: number): void {
    if (this.phase !== "approaching") {
      return;
    }

    if (this.entryNodeId !== null) {
      updateCitizenMovement(
        this.citizen,
        this.deps.navGraph,
        dt,
        this.entryNodeId,
        this.deps.walkSpeed
      );
    }

    if (this.distanceToEntry() <= ARRIVAL_THRESHOLD) {
      // Entering means standing at the door: snap to the entry point so the
      // occupied citizen's position is exact for renderer and queries.
      this.mutableCitizen.position = { ...this.building.entryPoint };
      this.deps.tracker.enterBuilding(this.citizen, this.building, time);
      this.phase = "inside";
    }
  }

  /**
   * Ends the activity. If the citizen is inside, places them at the
   * building's exit point and records the exit at simulation time `time`.
   * Calling finish while still approaching is a no-op: the citizen never
   * occupied the building, so there is nothing to emerge from.
   */
  finish(time: number): void {
    if (this.phase !== "inside") {
      return;
    }

    this.mutableCitizen.position = { ...this.building.exitPoint };
    this.deps.tracker.exitBuilding(this.citizen, this.building, time);
    this.phase = "exited";
  }

  private distanceToEntry(): number {
    const entry = this.building.entryPoint;
    const pos = this.mutableCitizen.position;
    const dx = pos.x - entry.x;
    const dy = pos.y - entry.y;
    const dz = pos.z - entry.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
}

/** Convenience factory matching the card's `enterBuildingActivity` name. */
export function enterBuildingActivity(
  citizen: Citizen,
  building: Building,
  deps: EnterBuildingActivityDeps
): EnterBuildingActivity {
  return new EnterBuildingActivity(citizen, building, deps);
}
