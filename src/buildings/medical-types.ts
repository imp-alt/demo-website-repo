import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * A civic medical facility entity extending the base Building interface.
 *
 * Adds a seed for procedural variation, physical dimensions used by the
 * mesh generator, and S4 entry/exit descriptors for the south (entry) and
 * north (exit) faces. Capacity carries the facility's patient capacity.
 *
 * This module carries the entity data only. Health-system behavior
 * (treatment, patient flow, staffing) is excluded from this card.
 */
export interface Medical extends Building {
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
