import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { MunicipalBuilding, MunicipalKind } from "./municipal-types.js";

/** Base footprint width of a depot building. */
const DEPOT_WIDTH = 15;

/** Base footprint depth of a depot building. */
const DEPOT_DEPTH = 10;

/** Wall height of a depot building. */
const DEPOT_HEIGHT = 4.5;

/** Base footprint width of a utility office building. */
const OFFICE_WIDTH = 11;

/** Base footprint depth of a utility office building. */
const OFFICE_DEPTH = 8;

/** Wall height of a utility office building. */
const OFFICE_HEIGHT = 4.2;

/**
 * Creates a municipal service building entity.
 *
 * The building satisfies the frozen `Building` interface
 * (type="municipal-service", distinct from the waste facility's
 * "municipal" type) and adds the service kind, a seed for procedural
 * variation, and physical dimensions for the mesh generator. Capacity
 * carries the facility's service capacity in service units; the entity
 * is data only — dispatch and service-request logic belong to later
 * milestones.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the walls, following the
 * convention in `src/core/types/position.ts`. The same points are
 * exposed as S4 `BuildingEntryPoint` descriptors so the navigation
 * graph can register them.
 *
 * @param id - Unique identifier for the building.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Service capacity in service units.
 * @param kind - Which municipal service the building provides.
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createMunicipalBuilding(
  id: string,
  position: Position,
  capacity: number,
  kind: MunicipalKind,
  seed: number = 0
): MunicipalBuilding {
  const dimensions =
    kind === "depot"
      ? {
          width: DEPOT_WIDTH,
          depth: DEPOT_DEPTH,
          height: DEPOT_HEIGHT,
        }
      : {
          width: OFFICE_WIDTH,
          depth: OFFICE_DEPTH,
          height: OFFICE_HEIGHT,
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
    type: "municipal-service",
    position,
    entryPoint,
    exitPoint,
    capacity,
    occupants: [],
    kind,
    seed,
    dimensions,
    entry,
    exit,
  };
}
