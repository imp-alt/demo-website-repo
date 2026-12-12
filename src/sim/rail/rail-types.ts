import type { Position } from "../../core/types/index.js";

/** A rail station: a place where trains stop to alight and board riders. */
export interface RailStation {
  /** The station's unique identifier. */
  readonly id: string;
  /** World-space position of the station platform. */
  readonly position: Position;
}

/**
 * A rail line: an ordered list of stations trains run between and back.
 *
 * `legPaths` optionally describes the polyline of each leg — the track
 * between `stationIds[i]` and `stationIds[i + 1]`. Each path must start and
 * end exactly at the two station positions; omitted legs run as straight
 * segments. The alignment builder in `rail-graph.ts` produces these from
 * settlement positions and terrain passability.
 */
export interface RailLine {
  /** The line's identifier. */
  readonly lineId: string;
  /** Ordered station identifiers; must hold at least two defined stations. */
  readonly stationIds: readonly string[];
  /** Per-leg track polylines, one per consecutive station pair. */
  readonly legPaths?: readonly (readonly Position[])[];
}

/** Registration options for a train running a line. */
export interface RailTrainOptions {
  /** Travel speed in world units per simulated second; must be positive. */
  readonly speed: number;
  /** Maximum riders aboard at once; must be a positive integer. */
  readonly capacity: number;
  /**
   * Simulated seconds (counted from system creation) at which the train
   * makes its first scheduled departure from its starting station. Must be
   * non-negative; defaults to 0. Spacing consecutive trains by a fixed
   * headway is what turns a fleet into a timetable.
   */
  readonly firstDepartureAt?: number;
}

/** A train's lifecycle state, mirroring the vehicle motion contract. */
export type RailTrainState =
  /** Running along the track toward its next station. */
  | "traveling"
  /** Standing at a station: waiting to depart or serving arrivals. */
  | "arrived";

/** A train's state, as a read-only snapshot. */
export interface RailTrainSnapshot {
  /** The train's identifier. */
  readonly id: string;
  /** The line the train runs. */
  readonly lineId: string;
  /** The station the train is heading toward (or standing at before departure). */
  readonly targetStationId: string;
  /** Travel speed in world units per simulated second. */
  readonly speed: number;
  /** Maximum riders aboard at once. */
  readonly capacity: number;
  /** The citizens currently aboard, in boarding order. */
  readonly passengerIds: readonly string[];
  /** The train's current simulation position — the authoritative one. */
  readonly position: Position;
  /**
   * The train's position at the end of the previous advance. Renderers
   * interpolate between this and `position`; because both come from sim
   * state, rendered positions agree with the simulation at tick boundaries.
   */
  readonly previousPosition: Position;
  /** The train's movement lifecycle state. */
  readonly state: RailTrainState;
}

/** The phases of one citizen's rail trip. */
export type RailRidePhase =
  /** Rail was chosen; the citizen waits at the origin station for a train. */
  | "waiting"
  /** Aboard a train travelling toward the destination station. */
  | "riding"
  /** The citizen alighted at the destination station. */
  | "completed";

/** One citizen's rail trip, as a read-only snapshot. */
export interface RailRideState {
  /** The citizen's identifier. */
  readonly citizenId: string;
  /** The line the citizen rides. */
  readonly lineId: string;
  /** The station where the trip starts. */
  readonly originStationId: string;
  /** The station where the trip ends. */
  readonly destinationStationId: string;
  /** The trip's current phase. */
  readonly phase: RailRidePhase;
  /**
   * The citizen's current world-space position: the origin station while
   * waiting, the train while riding, and the destination station once the
   * trip completed.
   */
  readonly position: Position;
}

/** The outcome of asking whether rail serves a trip. */
export interface RailTripChoice {
  /** True when rail was chosen and the citizen waits at the origin station. */
  readonly chosen: boolean;
  /** The line the citizen will ride, or null when the trip was refused. */
  readonly lineId: string | null;
  /** The user-visible reason the trip was refused, or null when chosen. */
  readonly reason: string | null;
}
