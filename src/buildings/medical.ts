import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { Medical } from "./medical-types.js";

/**
 * Creates a civic medical facility entity.
 *
 * The facility satisfies the frozen `Building` interface (type="civic")
 * and adds a seed for procedural variation and physical dimensions for
 * the mesh generator. Capacity carries the patient capacity; the
 * entity is data only, health-system behavior belongs to a later
 * milestone.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the walls, following the
 * convention in `src/core/types/position.ts`. The same points are exposed
 * as S4 `BuildingEntryPoint` descriptors so the navigation graph can
 * register them.
 *
 * @param id - Unique identifier for the facility.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Patient capacity (typically 20–120).
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createMedical(
  id: string,
  position: Position,
  capacity: number,
  seed: number = 0
): Medical {
  const dimensions = {
    width: 11,
    depth: 8,
    height: 4,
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
    type: "civic",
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
