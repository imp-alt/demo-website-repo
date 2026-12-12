import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * The distinct monument designs the geometry module can build. Every design
 * shares the plaza pad, stepped base, and entrance gate; the design selects
 * the silhouette that rises from the base. Which design a monument carries
 * is chosen from its seed, so monuments read differently across a city.
 */
export const MONUMENT_DESIGNS = [
  "obelisk",
  "column",
  "statue",
  "monolith",
] as const;

/** One of the {@link MONUMENT_DESIGNS} silhouettes. */
export type MonumentDesignId = (typeof MONUMENT_DESIGNS)[number];

/**
 * A monument or town-square landmark entity extending the base Building
 * interface.
 *
 * The inherited `capacity` field carries how many people the plaza holds at
 * once. Adds the seeded design id (see `MONUMENT_DESIGNS`), physical
 * dimensions for the mesh generator, and S4 entry/exit descriptors for the
 * south (entry) and north (exit) faces, following the convention in
 * `src/core/types/position.ts`.
 */
export interface Monument extends Building {
  /** Seed the design and variation were derived from. */
  readonly seed: number;
  /** The silhouette this monument builds; selected from the seed. */
  readonly design: MonumentDesignId;
  readonly dimensions: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  };
  readonly entry: BuildingEntryPoint;
  readonly exit: BuildingEntryPoint;
}
