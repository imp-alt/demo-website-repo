import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { WasteFacility } from "./waste-types.js";

/**
 * Creates a municipal waste collection facility entity.
 *
 * The facility satisfies the frozen `Building` interface
 * (type="municipal") and adds a seed for procedural variation and
 * physical dimensions for the mesh generator. Capacity carries the
 * facility's processing capacity in resource units; the entity is data
 * only, collection vehicles and waste-flow behavior belong to M3.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the walls, following the
 * convention in `src/core/types/position.ts`. The same points are
 * exposed as S4 `BuildingEntryPoint` descriptors so the navigation
 * graph can register them.
 *
 * @param id - Unique identifier for the facility.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Processing capacity in resource units.
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createWasteFacility(
  id: string,
  position: Position,
  capacity: number,
  seed: number = 0
): WasteFacility {
  const dimensions = {
    width: 13,
    depth: 9,
    height: 4.5,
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
    type: "municipal",
    position,
    entryPoint,
    exitPoint,
    capacity,
    occupants: [],
    seed,
    dimensions,
    entry,
    exit,
  };
}
