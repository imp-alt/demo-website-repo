import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { FerrisWheel } from "./ferris-wheel-types.js";
import { FERRIS_WHEEL_HOURS } from "./ferris-wheel-types.js";

/**
 * Creates a ferris-wheel landmark entity.
 *
 * The wheel satisfies the frozen `Building` interface (type="civic") and
 * adds a seed for procedural variation, physical dimensions for the mesh
 * generator, the standard operating hours, and S4 entry/exit descriptors.
 * Capacity carries how many riders the wheel loads at once.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the footprint edge, following the
 * convention in `src/core/types/position.ts`. The same points are exposed
 * as S4 `BuildingEntryPoint` descriptors so the navigation graph can
 * register them.
 *
 * @param id - Unique identifier for the wheel.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Rider capacity loaded per turn.
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createFerrisWheel(
  id: string,
  position: Position,
  capacity: number,
  seed: number = 0
): FerrisWheel {
  const dimensions = {
    width: 12,
    depth: 8,
    height: 14,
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
    hours: FERRIS_WHEEL_HOURS,
    entry,
    exit,
  };
}
