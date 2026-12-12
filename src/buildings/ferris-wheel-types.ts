import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { VenueHours } from "./venue-hours.js";

/**
 * The ferris wheel's standard operating window: mid-morning to close of
 * day. The window sits inside the park-district open bands (06:00–21:00
 * per `src/world/districts/profiles.ts`), so the venue never invites
 * visitors while its neighbourhood's gates are locked.
 */
export const FERRIS_WHEEL_HOURS: VenueHours = {
  startHour: 10,
  endHour: 21,
};

/**
 * A ferris-wheel landmark entity extending the base Building interface.
 *
 * The inherited `capacity` field carries how many riders the wheel loads
 * at once. Adds a seed for procedural variation, physical dimensions used
 * by the mesh generator, the venue's operating hours, and S4 entry/exit
 * descriptors for the south (entry) and north (exit) faces.
 *
 * The hours are data consumed by the decision path's venue gating; ride
 * physics, queues, and ticketing are excluded from this module.
 */
export interface FerrisWheel extends Building {
  /** Seed for procedural mesh variation. */
  readonly seed: number;
  readonly dimensions: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  };
  /** Operating window; visitors only choose the wheel inside these hours. */
  readonly hours: VenueHours;
  readonly entry: BuildingEntryPoint;
  readonly exit: BuildingEntryPoint;
}
