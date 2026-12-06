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

/** Default walk speed in world units per second. */
export const WALK_SPEED = 1.5;
