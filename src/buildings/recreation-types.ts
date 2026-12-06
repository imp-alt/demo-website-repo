import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * A recreational facility entity extending the base Building interface.
 *
 * The inherited `capacity` field carries the facility's visitor capacity —
 * how many people it can hold at once. Adds a seed for procedural
 * variation, physical dimensions used by the mesh generator, and S4
 * entry/exit descriptors for the south (entry) and north (exit) faces.
 *
 * Leisure-visit behaviour (who visits, for how long, what it costs) is
 * excluded from this module and belongs to a later milestone; the entity
 * is data only.
 */
export interface RecreationFacility extends Building {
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
