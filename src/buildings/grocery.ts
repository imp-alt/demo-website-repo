import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { Grocery, Inventory } from "./grocery-types.js";

/** Static default inventory carried by a newly created grocery store. */
const DEFAULT_INVENTORY: Inventory = {
  food: ["bread", "milk", "eggs", "produce", "grains"],
  goods: ["household items", "cleaning supplies", "paper goods"],
};

/**
 * Creates a commercial grocery store entity.
 *
 * The grocery store satisfies the frozen `Building` interface
 * (type="commercial") and adds a customer list, inventory, a seed for
 * procedural variation, and physical dimensions for the mesh generator.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the walls, following the
 * convention in `src/core/types/position.ts`. The same points are exposed
 * as S4 `BuildingEntryPoint` descriptors so the navigation graph can
 * register them; citizens path to the entry point to buy food (M2.5).
 *
 * @param id - Unique identifier for the grocery store.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Maximum number of customers (typically 20–40).
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createGrocery(
  id: string,
  position: Position,
  capacity: number,
  seed: number = 0
): Grocery {
  const dimensions = {
    width: 10,
    depth: 7,
    height: 4,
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
    type: "commercial",
    position,
    entryPoint,
    exitPoint,
    capacity,
    occupants: [],
    customers: [],
    inventory: DEFAULT_INVENTORY,
    seed,
    dimensions,
    entry,
    exit,
  };
}
