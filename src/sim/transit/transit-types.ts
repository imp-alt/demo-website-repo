import type { Position } from "../../core/types/index.js";
import type { VehicleMotionState } from "../vehicles/vehicles-types.js";

/** A stop on a transit route: a place citizens board and alight. */
export interface TransitStop {
  /** The stop's unique identifier. */
  readonly id: string;
  /**
   * World-space position of the stop. Like vehicle destinations in
   * `src/sim/vehicles`, a stop is served by the road-network node
   * nearest to this position.
   */
  readonly position: Position;
}

/**
 * A transit route: an ordered list of stops a bus travels in order and
 * loops back through.
 */
export interface TransitRoute {
  /** The route's identifier, matching the route labels facilities serve. */
  readonly routeId: string;
  /**
   * Ordered stop identifiers; a bus starts its lap at the first stop.
   * Must hold at least two stops.
   */
  readonly stopIds: readonly string[];
}

/** Registration options for a route bus. */
export interface TransitBusOptions {
  /** Travel speed in world units per simulated second; must be positive. */
  readonly speed: number;
  /** Maximum riders aboard at once; must be a positive integer. */
  readonly capacity: number;
}

/** The phases of one citizen's transit trip. */
export type TransitRidePhase =
  /** Transit was chosen; the citizen waits at the origin stop for a bus. */
  | "waiting"
  /** Aboard a bus travelling toward the destination stop. */
  | "riding"
  /** The citizen alighted at the destination stop. */
  | "completed";

/** One citizen's transit trip, as a read-only snapshot. */
export interface TransitRideState {
  /** The citizen's identifier. */
  readonly citizenId: string;
  /** The route the citizen rides. */
  readonly routeId: string;
  /** The stop where the trip starts. */
  readonly originStopId: string;
  /** The stop where the trip ends. */
  readonly destinationStopId: string;
  /** The trip's current phase. */
  readonly phase: TransitRidePhase;
  /**
   * The citizen's current world-space position: the origin stop while
   * waiting, the bus while riding, and the destination stop once the
   * trip completed.
   */
  readonly position: Position;
}

/** The outcome of asking whether transit serves a trip. */
export interface TransitTripChoice {
  /** True when transit was chosen and the citizen waits at the origin stop. */
  readonly chosen: boolean;
  /** The route the citizen will ride, or null when transit was refused. */
  readonly routeId: string | null;
  /** The user-visible reason transit was refused, or null when chosen. */
  readonly reason: string | null;
}

/** A route bus's state, as a read-only snapshot. */
export interface TransitBusSnapshot {
  /** The bus's identifier. */
  readonly id: string;
  /** The route the bus runs. */
  readonly routeId: string;
  /** The stop the bus is currently heading toward. */
  readonly targetStopId: string;
  /** Travel speed in world units per simulated second. */
  readonly speed: number;
  /** Maximum riders aboard at once. */
  readonly capacity: number;
  /** The citizens currently aboard, in boarding order. */
  readonly passengerIds: readonly string[];
  /** The bus's current simulation position — the authoritative one. */
  readonly position: Position;
  /**
   * The bus's position at the end of the previous advance. Renderers
   * interpolate between this and `position`; because both come from sim
   * state, rendered positions agree with the simulation at tick
   * boundaries.
   */
  readonly previousPosition: Position;
  /** The bus's movement lifecycle state. */
  readonly state: VehicleMotionState;
}
