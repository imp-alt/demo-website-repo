import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { Warehouse } from "./warehouse-types.js";

/**
 * Creates a warehouse (logistics) entity.
 *
 * The warehouse satisfies the frozen `Building` interface
 * (type="logistics") and adds an inventory list, a seed for procedural
 * variation, and physical dimensions for the mesh generator. `capacity`
 * is the storage limit in resource units (typically 100–500); M3.5
 * (inventory replenishment + delivery routes) consumes it.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the walls, following the
 * convention in `src/core/types/position.ts`. The same points are
 * exposed as S4 `BuildingEntryPoint` descriptors so the navigation
 * graph can register them; delivery units path to the entry point and
 * leave via the exit point (M3.5).
 *
 * @param id - Unique identifier for the warehouse.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Maximum number of resource units the warehouse stores.
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createWarehouse(
  id: string,
  position: Position,
  capacity: number,
  seed: number = 0
): Warehouse {
  const dimensions = {
    width: 12,
    depth: 9,
    height: 5,
  };

  const entryPoint: Position = {
    x: position.x,
    y: 0,
    z: position.z + dimensions.depth / 2 + 1,
  };

  const exitPoint: Position = {
    x: position.x,
    y: 0,
    z: position.z - dimensions.depth / 2 - 1,
  };

  const entry: BuildingEntryPoint = {
    buildingId: id,
    position: entryPoint,
    nodeId: `${id}-entry`,
  };

  const exit: BuildingEntryPoint = {
    buildingId: id,
    position: exitPoint,
    nodeId: `${id}-exit`,
  };

  return {
    id,
    type: "logistics",
    position,
    entryPoint,
    exitPoint,
    capacity,
    occupants: [],
    inventory: [],
    seed,
    dimensions,
    entry,
    exit,
  };
}
