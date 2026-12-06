import type { Position } from "../core/types/index.js";
import type { House } from "./house-types.js";

/**
 * Creates a residential house entity.
 *
 * The house satisfies the frozen `Building` interface (type="residential")
 * and adds household membership, a seed for procedural variation, and
 * physical dimensions for the mesh generator.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0), following the same convention as `src/sim/buildings.ts`.
 *
 * @param id - Unique identifier for the house.
 * @param position - World-space position (center of the house footprint).
 * @param capacity - Maximum number of occupants (typically 4–8).
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createHouse(
  id: string,
  position: Position,
  capacity: number,
  seed: number = 0
): House {
  const entryPoint: Position = {
    x: position.x,
    y: 0,
    z: position.z + 5,
  };

  const exitPoint: Position = {
    x: position.x,
    y: 0,
    z: position.z - 5,
  };

  const dimensions = {
    width: 4,
    depth: 4,
    height: 3,
  };

  return {
    id,
    type: "residential",
    position,
    entryPoint,
    exitPoint,
    capacity,
    occupants: [],
    household: [],
    seed,
    dimensions,
  };
}
