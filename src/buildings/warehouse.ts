import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { Inventory, Warehouse } from "./warehouse-types.js";

/** Static default stock list carried by a newly created warehouse. */
const DEFAULT_INVENTORY: Inventory = {
  items: ["pallets", "crates", "barrels", "bulk goods"],
};

/**
 * Creates a logistics warehouse entity.
 *
 * The warehouse satisfies the frozen `Building` interface
 * (type="logistics") and adds a stored-stock inventory, a seed for
 * procedural variation, and physical dimensions for the mesh generator.
 *
 * Entry is on the south face (+Z) at the loading dock, exit on the north
 * face (-Z), both at ground level (y = 0) one unit clear of the walls,
 * following the convention in `src/core/types/position.ts`. The same
 * points are exposed as S4 `BuildingEntryPoint` descriptors so the
 * navigation graph can register them; M3.5 will use them for inventory
 * replenishment and delivery routes.
 *
 * @param id - Unique identifier for the warehouse.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Storage capacity in units (typically 100–500).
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
    depth: 8,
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
    inventory: DEFAULT_INVENTORY,
    seed,
    dimensions,
    entry,
    exit,
  };
}
