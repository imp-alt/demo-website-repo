import type { Position } from "../core/types/index.js";
import type { JobPosition, Office } from "./office-types.js";

/**
 * Height of one office floor in world units (metres).
 *
 * The mesh generator (office-geometry.ts) derives its window rows from the
 * same floor height, so entity and mesh stay visually consistent.
 */
const FLOOR_HEIGHT = 3;

/**
 * Creates a commercial office entity.
 *
 * The office satisfies the frozen `Building` interface (type="commercial")
 * and adds a worker roster, job positions (one per capacity slot), a seed
 * for procedural variation, and physical dimensions for the mesh generator.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0), following the convention documented in
 * `src/core/types/position.ts`. Navigation wiring (BuildingEntryPoint
 * descriptors) stays in the sim layer, which consumes these positions.
 *
 * @param id - Unique identifier for the office.
 * @param position - World-space position (center of the office footprint).
 * @param capacity - Maximum number of workers (typically 20–50).
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createOffice(
  id: string,
  position: Position,
  capacity: number,
  seed: number = 0
): Office {
  const floors = Math.min(6, Math.max(2, Math.ceil(capacity / 10)));
  const height = floors * FLOOR_HEIGHT;

  const dimensions = {
    width: 8,
    depth: 6,
    height,
  };

  const entryPoint: Position = {
    x: position.x,
    y: 0,
    z: position.z + dimensions.depth / 2,
  };

  const exitPoint: Position = {
    x: position.x,
    y: 0,
    z: position.z - dimensions.depth / 2,
  };

  const jobPositions: JobPosition[] = Array.from(
    { length: capacity },
    (_, i): JobPosition => ({
      id: `${id}-job-${i}`,
      title: `Position ${i + 1}`,
    })
  );

  return {
    id,
    type: "commercial",
    position,
    entryPoint,
    exitPoint,
    capacity,
    occupants: [],
    workers: [],
    jobPositions,
    seed,
    dimensions,
  };
}
