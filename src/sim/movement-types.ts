/**
 * Movement state for a citizen walking along a navigation graph path.
 *
 * Stored externally (WeakMap) keyed by citizen object to avoid mutating
 * the frozen Citizen interface.
 */
export interface MovementState {
  /** The full path as an ordered list of node IDs. */
  readonly path: readonly string[];

  /** Index of the current segment (0-based, points into path). */
  segmentIndex: number;

  /** Distance traveled along the current segment (world units). */
  progress: number;

  /** Walk speed in world units per second. */
  walkSpeed: number;
}

/** Default walk speed in world units per simulated second. */
export const WALK_SPEED = 1.5;

/**
 * Walk speed for generated-city journeys, in world units per simulated
 * second. Home→work paths on the scale city run ~300 world units at the
 * median, so at 10 u/s a typical journey lasts tens of simulated seconds —
 * a small fraction of the documented sim-day (see the time model in
 * src/sim/live-world.ts) instead of spanning it. Movement stays continuous:
 * this budget is consumed along path segments, never jumped.
 */
export const CITY_WALK_SPEED = 10;
