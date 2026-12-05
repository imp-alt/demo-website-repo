import type { Building } from "../core/types/index.js";
import type { Position } from "../core/types/index.js";

/**
 * Creates a minimal building entity for the reference slice.
 *
 * The building has no functional properties (capacity, inventory, etc.) — just
 * identity, position, and entry/exit points. Entry is on the south face (+Z),
 * exit on the north face (-Z), both at ground level (y = 0).
 */
export function createBuilding(
  id: string,
  type: string,
  position: Position
): Building {
  // Building dimensions for the slice: 10x10x10 box centered at position.
  // Entry is at south face (position.z + 5), exit at north face (position.z - 5).
  // For a building at z=20, entry is at z=25.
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

  return {
    id,
    type,
    position,
    entryPoint,
    exitPoint,
    capacity: 0,
    occupants: [],
  };
}
