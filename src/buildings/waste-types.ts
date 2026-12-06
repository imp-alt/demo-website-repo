import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * A municipal waste collection facility entity extending the base
 * Building interface.
 *
 * Adds a seed for procedural variation, physical dimensions used by the
 * mesh generator, and S4 entry/exit descriptors for the south (entry) and
 * north (exit) faces. Capacity carries the facility's processing capacity
 * in resource units.
 *
 * This module carries the entity data only. Collection vehicles and
 * waste-flow behavior are excluded (M3).
 */
export interface WasteFacility extends Building {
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
