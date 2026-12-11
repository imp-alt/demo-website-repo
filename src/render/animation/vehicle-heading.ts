import type { Position } from "../../core/types/index.js";

/** Below this rendered displacement a vehicle counts as standing still. */
export const HEADING_MOVEMENT_EPSILON = 1e-3;

/**
 * Heading in radians for a vehicle that moved from `from` to `to`, or null
 * when the displacement is under {@link HEADING_MOVEMENT_EPSILON}.
 *
 * A null result tells the caller to hold the last heading: an arrived,
 * boarded, or pathless vehicle keeps facing where it stopped rather than
 * snapping anywhere. Local +Z is the facing axis, matching the yaw convention
 * three.js applies to mesh.rotation.y.
 */
export function headingYaw(from: Position, to: Position): number | null {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  if (Math.hypot(dx, dz) < HEADING_MOVEMENT_EPSILON) {
    return null;
  }
  return Math.atan2(dx, dz);
}
