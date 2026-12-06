import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { TransitFacility, TransitSchedule } from "./transit-types.js";

/**
 * Creates a public transport facility (bus stop/station) entity.
 *
 * The facility satisfies the frozen `Building` interface
 * (type="transit") and adds the routes served, a timetable of service
 * windows, a seed for procedural variation, and physical dimensions for
 * the mesh generator. Capacity carries the facility's waiting capacity
 * in people; the entity is data only — the full public-transport
 * simulation (vehicles, arrivals, boarding) is excluded.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the walls, following the
 * convention in `src/core/types/position.ts`. The same points are
 * exposed as S4 `BuildingEntryPoint` descriptors so the navigation
 * graph can register them.
 *
 * @param id - Unique identifier for the facility.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Waiting capacity in people.
 * @param routes - Route identifiers the facility serves.
 * @param schedule - Service windows mapping hours of the day to routes.
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createTransitFacility(
  id: string,
  position: Position,
  capacity: number,
  routes: readonly string[],
  schedule: readonly TransitSchedule[],
  seed: number = 0
): TransitFacility {
  const dimensions = {
    width: 12,
    depth: 7,
    height: 3.05,
  };

  const entryPoint: Position = {
    x: position.x,
    y: 0,
    z: position.z + dimensions.depth / 2 + 1,
  };

  const exitPoint: Position = {
    x: position.x,
    y: 0,
    z: position.z - dimensions.depth / 2 - 1,
  };

  const entry: BuildingEntryPoint = {
    buildingId: id,
    position: entryPoint,
    nodeId: `${id}-entry`,
  };

  const exit: BuildingEntryPoint = {
    buildingId: id,
    position: exitPoint,
    nodeId: `${id}-exit`,
  };

  return {
    id,
    type: "transit",
    position,
    entryPoint,
    exitPoint,
    capacity,
    occupants: [],
    routes,
    schedule,
    seed,
    dimensions,
    entry,
    exit,
  };
}
