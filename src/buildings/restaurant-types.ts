import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * A menu item served at a restaurant.
 *
 * Prices are integer cents, following the `Money.amount` convention.
 * This module carries the item list only; menu management belongs to
 * a later milestone.
 */
export interface MenuItem {
  readonly id: string;
  readonly name: string;
  readonly price: number;
}

/**
 * A commercial restaurant entity extending the base Building interface.
 *
 * Adds the customer list, menu items, a seed for procedural variation,
 * physical dimensions used by the mesh generator, and S4 entry/exit
 * descriptors for the south (entry) and north (exit) faces.
 */
export interface Restaurant extends Building {
  readonly customers: readonly string[];
  readonly menu: readonly MenuItem[];
  readonly seed: number;
  readonly dimensions: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  };
  readonly entry: BuildingEntryPoint;
  readonly exit: BuildingEntryPoint;
}

/**
 * A cafe — a restaurant with outdoor seating.
 */
export interface Cafe extends Restaurant {
  readonly outdoorSeating: boolean;
}
