import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * The static stock a grocery store carries.
 *
 * Inventory management (restocking, selling, price changes) belongs to a
 * later milestone; this type carries the data only.
 */
export interface Inventory {
  readonly food: readonly string[];
  readonly goods: readonly string[];
}

/**
 * A commercial grocery store entity extending the base Building interface.
 *
 * Adds the customer list, inventory, a seed for procedural variation,
 * physical dimensions used by the mesh generator, and S4 entry/exit
 * descriptors for the south (entry) and north (exit) faces.
 */
export interface Grocery extends Building {
  readonly customers: readonly string[];
  readonly inventory: Inventory;
  readonly seed: number;
  readonly dimensions: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  };
  readonly entry: BuildingEntryPoint;
  readonly exit: BuildingEntryPoint;
}
