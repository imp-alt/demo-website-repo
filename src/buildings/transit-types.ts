import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * A transit service window: a time-of-day range mapped to a route label.
 *
 * The shape mirrors the `SchoolSchedule` convention in `school-types.ts`
 * so timetables read the same way across building entities. This module
 * carries the schedule only; tick-driven service behaviour (arrivals,
 * departures, passenger boarding) is excluded — the full
 * public-transport simulation belongs to a later milestone.
 */
export interface TransitSchedule {
  /** Start of the time range (hour, 0–23). */
  readonly startHour: number;
  /** End of the time range (hour, 1–24, exclusive). */
  readonly endHour: number;
  /** Route identifier served during this time window. */
  readonly route: string;
}

/**
 * A public transport facility (bus stop/station) entity extending the
 * base Building interface.
 *
 * Adds the routes served and the timetable keyed by route label, a seed
 * for procedural variation, physical dimensions used by the mesh
 * generator, and S4 entry/exit descriptors for the south (entry) and
 * north (exit) faces. Capacity carries the facility's waiting capacity
 * in people.
 *
 * The route and schedule fields are data only; they are rendered as
 * signage references and tracked on the entity, but no vehicle, route,
 * or passenger simulation reads them yet.
 */
export interface TransitFacility extends Building {
  /** Route identifiers this facility serves. */
  readonly routes: readonly string[];
  /** Service windows mapping hours of the day to routes. */
  readonly schedule: readonly TransitSchedule[];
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
