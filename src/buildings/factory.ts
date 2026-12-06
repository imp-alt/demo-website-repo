import type { Position, ResourceId } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { Factory, ProductionOutput } from "./factory-types.js";

/**
 * Default production rate carried by a newly created factory.
 *
 * Units are resource units per simulation tick. M3.4 (resource
 * production) consumes this rate; this card only carries the data.
 */
const DEFAULT_PRODUCTION_RATE = 1;

/**
 * Creates an industrial factory entity.
 *
 * The factory satisfies the frozen `Building` interface
 * (type="industrial") and adds a worker roster, production output, a
 * seed for procedural variation, and physical dimensions for the mesh
 * generator.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the walls, following the
 * convention in `src/core/types/position.ts`. The same points are exposed
 * as S4 `BuildingEntryPoint` descriptors so the navigation graph can
 * register them; workers path to the entry point to start a shift (M3.7).
 *
 * @param id - Unique identifier for the factory.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Maximum number of workers (typically 10–25).
 * @param resourceType - The resource this factory produces.
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createFactory(
  id: string,
  position: Position,
  capacity: number,
  resourceType: ResourceId,
  seed: number = 0
): Factory {
  const dimensions = {
    width: 10,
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

  const production: ProductionOutput = {
    resource: resourceType,
    rate: DEFAULT_PRODUCTION_RATE,
  };

  return {
    id,
    type: "industrial",
    position,
    entryPoint,
    exitPoint,
    capacity,
    occupants: [],
    workers: [],
    production,
    seed,
    dimensions,
    entry,
    exit,
  };
}
