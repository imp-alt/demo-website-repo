import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * The static stock a warehouse stores.
 *
 * Inventory management (restocking, distribution, delivery routes) belongs
 * to a later milestone (M3.5); this type carries the data only.
 */
export interface Inventory {
  readonly items: readonly string[];
}

/**
 * A logistics warehouse entity extending the base Building interface.
 *
 * Adds the stored-stock inventory, a seed for procedural variation,
 * physical dimensions used by the mesh generator, and S4 entry/exit
 * descriptors for the south (entry, at the loading dock) and north (exit)
 * faces.
 */
export interface Warehouse extends Building {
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
