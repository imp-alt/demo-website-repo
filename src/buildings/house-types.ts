import type { Building } from "../core/types/index.js";

/**
 * A residential house entity extending the base Building interface.
 *
 * Adds household membership, a seed for procedural variation, and
 * physical dimensions used by the mesh generator.
 */
export interface House extends Building {
  readonly household: readonly string[];
  readonly seed: number;
  readonly dimensions: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  };
}

/**
 * A multi-story apartment building extending House.
 *
 * Adds a floors count for taller residential structures.
 */
export interface Apartment extends House {
  readonly floors: number;
}

/**
 * A household — a group of citizens sharing a residence.
 */
export interface Household {
  readonly id: string;
  readonly memberIds: readonly string[];
}
