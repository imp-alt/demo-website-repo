/**
 * World coordinate system — right-handed, Y-up.
 *
 * - +X: east
 * - +Y: up (altitude above ground)
 * - +Z: south
 *
 * Ground level is y = 0. All positions are in world units (metres).
 *
 * Building entry/exit convention:
 * - entryPoint is on the south face (+Z side) of the building, at ground level (y = 0).
 * - exitPoint is on the north face (-Z side) of the building, at ground level (y = 0).
 *
 * Citizens path to the entryPoint to enter a building and path from the
 * exitPoint to leave it. Both points are expressed in world coordinates.
 */

/** A 3-component vector in world space (direction or magnitude, not necessarily a position). */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A position in the world coordinate system (right-handed, Y-up, ground at y = 0). */
export interface Position {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
