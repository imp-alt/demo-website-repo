import type { Position } from "../../core/types/index.js";

/** The operational purpose a vehicle fulfils on the road network. */
export type VehiclePurpose = "delivery" | "waste" | "transit";

/** Registration options for a vehicle: where it starts, where it is bound, and how fast it moves. */
export interface VehicleOptions {
  /** The vehicle's starting position in world space; resolved to the nearest road-network node. */
  readonly start: Position;
  /** The vehicle's destination in world space; resolved to the nearest road-network node. */
  readonly destination: Position;
  /** Travel speed in world units per simulated second; must be positive. */
  readonly speed: number;
}

/** A vehicle's lifecycle state. */
export type VehicleMotionState =
  /** Driving along its road path toward the destination. */
  | "traveling"
  /** Reached the road-network node serving its destination. */
  | "arrived"
  /** No road path exists between the vehicle and its destination; it stays put. */
  | "no-path";

/** A vehicle's state as a read-only snapshot. */
export interface VehicleSnapshot {
  /** The vehicle's identifier. */
  readonly id: string;
  /** The operational purpose this vehicle fulfils. */
  readonly purpose: VehiclePurpose;
  /** The registered destination in world space. */
  readonly destination: Position;
  /** Travel speed in world units per simulated second. */
  readonly speed: number;
  /** The vehicle's current simulation position — the authoritative one. */
  readonly position: Position;
  /**
   * The vehicle's position at the end of the previous advance. Renderers
   * interpolate between this and `position`; because both come from sim
   * state, rendered positions agree with the simulation at tick boundaries.
   */
  readonly previousPosition: Position;
  /** The vehicle's lifecycle state. */
  readonly state: VehicleMotionState;
}
