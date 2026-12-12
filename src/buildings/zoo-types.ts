import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { VenueHours } from "./venue-hours.js";

/**
 * The zoo's standard operating window: morning to early evening. The window
 * sits inside the park-district open bands (06:00–21:00 per
 * `src/world/districts/profiles.ts`), so the venue never invites visitors
 * while its neighbourhood's gates are locked.
 */
export const ZOO_HOURS: VenueHours = {
  startHour: 8,
  endHour: 18,
};

/**
 * A zoo landmark entity extending the base Building interface.
 *
 * The inherited `capacity` field carries how many visitors the grounds hold
 * at once — the largest capacity of any landmark kind. Adds a seed for
 * procedural variation, physical dimensions used by the mesh generator, the
 * venue's operating hours, and S4 entry/exit descriptors for the south
 * (entry) and north (exit) faces.
 *
 * The hours are data consumed by the decision path's venue gating; animal
 * behaviour and husbandry are excluded from this module.
 */
export interface Zoo extends Building {
  /** Seed for procedural mesh variation. */
  readonly seed: number;
  readonly dimensions: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  };
  /** Operating window; visitors only choose the zoo inside these hours. */
  readonly hours: VenueHours;
  readonly entry: BuildingEntryPoint;
  readonly exit: BuildingEntryPoint;
}
