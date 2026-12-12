import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { Zoo } from "./zoo-types.js";
import { ZOO_HOURS } from "./zoo-types.js";

/**
 * Creates a zoo landmark entity.
 *
 * The zoo satisfies the frozen `Building` interface (type="civic") and adds
 * a seed for procedural variation, physical dimensions for the mesh
 * generator, the standard operating hours, and S4 entry/exit descriptors.
 * Capacity carries how many visitors the grounds hold at once.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the grounds edge, following the
 * convention in `src/core/types/position.ts`. The same points are exposed
 * as S4 `BuildingEntryPoint` descriptors so the navigation graph can
 * register them.
 *
 * @param id - Unique identifier for the zoo.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Visitor capacity of the grounds.
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createZoo(
  id: string,
  position: Position,
  capacity: number,
  seed: number = 0
): Zoo {
  const dimensions = {
    width: 14,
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
    type: "civic",
    position,
    entryPoint,
    exitPoint,
    capacity,
    occupants: [],
    seed,
    dimensions,
    hours: ZOO_HOURS,
    entry,
    exit,
  };
}
