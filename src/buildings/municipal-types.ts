import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * The municipal service building kinds.
 *
 * A depot houses and dispatches municipal vehicles; a utility office is
 * the public-facing service counter for utility requests. The kind
 * selects which geometry and functional props the mesh generator builds.
 */
export type MunicipalKind = "depot" | "utility-office";

/**
 * A municipal service building entity extending the base Building
 * interface.
 *
 * Adds the service kind, a seed for procedural variation, physical
 * dimensions used by the mesh generator, and S4 entry/exit descriptors
 * for the south (entry) and north (exit) faces. Capacity carries the
 * facility's service capacity in service units (vehicle bays for a
 * depot, service requests for a utility office).
 *
 * This module carries the entity data only. Service logic (dispatch,
 * request handling) is explicitly excluded and belongs to later
 * milestones.
 */
export interface MunicipalBuilding extends Building {
  /** Which municipal service this building provides. */
  readonly kind: MunicipalKind;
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
