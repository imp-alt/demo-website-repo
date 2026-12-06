import type { Building, ResourceId } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * A single resource held in a warehouse.
 *
 * Carries the resource type and the stored amount only. The actual
 * inventory management (replenishment, distribution) belongs to the
 * logistics milestone (M3.5); this type is data only.
 */
export interface Inventory {
  /** The resource stored in the warehouse (one of the core resource types). */
  readonly resource: ResourceId;
  /** Amount of the resource currently stored, in resource units. */
  readonly amount: number;
}

/**
 * A warehouse (logistics) entity extending the base Building interface.
 *
 * Adds the inventory list, a seed for procedural variation, physical
 * dimensions used by the mesh generator, and S4 entry/exit descriptors
 * for the south (entry) and north (exit) faces. `capacity` is the
 * maximum number of resource units the warehouse can store.
 */
export interface Warehouse extends Building {
  /** Resources currently stored, with amounts; starts empty. */
  readonly inventory: readonly Inventory[];
  /** Seed for procedural mesh variation. */
  readonly seed: number;
  readonly dimensions: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  };
  readonly entry: BuildingEntryPoint;
  readonly exit: BuildingEntryPoint;
}
