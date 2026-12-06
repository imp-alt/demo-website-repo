import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { MenuItem, Restaurant } from "./restaurant-types.js";

/** Static default menu carried by a newly created restaurant. */
const DEFAULT_MENU: readonly MenuItem[] = [
  { id: "restaurant-menu-soup", name: "Soup", price: 800 },
  { id: "restaurant-menu-salad", name: "Salad", price: 1000 },
  { id: "restaurant-menu-pasta", name: "Pasta", price: 1400 },
];

/**
 * Creates a commercial restaurant entity.
 *
 * The restaurant satisfies the frozen `Building` interface
 * (type="commercial") and adds a customer list, menu items, a seed for
 * procedural variation, and physical dimensions for the mesh generator.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the walls, following the
 * convention in `src/core/types/position.ts`. The same points are exposed
 * as S4 `BuildingEntryPoint` descriptors so the navigation graph can
 * register them; citizens path to the entry point to enter (M2.5).
 *
 * @param id - Unique identifier for the restaurant.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Maximum number of customers (typically 15–30).
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createRestaurant(
  id: string,
  position: Position,
  capacity: number,
  seed: number = 0
): Restaurant {
  const dimensions = {
    width: 8,
    depth: 6,
    height: 3.5,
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
    menu: DEFAULT_MENU,
    seed,
    dimensions,
    entry,
    exit,
  };
}
