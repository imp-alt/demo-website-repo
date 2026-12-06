import type { Building, ResourceId } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * What a factory produces.
 *
 * Carries the resource type and the production rate only. The actual
 * production logic (consuming rate over time, yielding resources) belongs
 * to the resource-production milestone (M3.4); this type is data only.
 */
export interface ProductionOutput {
  /** The resource the factory produces (one of the core resource types). */
  readonly resource: ResourceId;
  /** Production rate in resource units per simulation tick. */
  readonly rate: number;
}

/**
 * An industrial factory entity extending the base Building interface.
 *
 * Adds the worker roster, production output, a seed for procedural
 * variation, physical dimensions used by the mesh generator, and S4
 * entry/exit descriptors for the south (entry) and north (exit) faces.
 */
export interface Factory extends Building {
  /** Worker IDs currently assigned to this factory; starts empty. */
  readonly workers: readonly string[];
  /** The factory's production output (resource type + rate). */
  readonly production: ProductionOutput;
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
