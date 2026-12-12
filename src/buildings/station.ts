import type { Building, Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * A railway station entity extending the base Building interface.
 *
 * Adds a seed for procedural variation, physical dimensions used by the
 * mesh generator, and S4 entry/exit descriptors for the south (entry) and
 * north (exit) faces. Capacity carries the waiting-room capacity in people.
 * The entity is data only; train scheduling, track alignment, and passenger
 * flow belong to the rail subsystem in `src/sim/rail`.
 */
export interface Station extends Building {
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

/**
 * Creates a railway station entity for one settlement anchor.
 *
 * The station satisfies the frozen `Building` interface (type="station")
 * and follows the entry convention in `src/core/types/position.ts`: entry
 * on the south face (+Z), exit on the north face (−Z), both at ground level
 * (y = 0) one unit clear of the walls. The same points are exposed as S4
 * `BuildingEntryPoint` descriptors so the navigation graph can register
 * them like every other generated building's doors.
 *
 * @param id - Unique identifier for the station.
 * @param position - World-space position (center of the footprint).
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createStation(
  id: string,
  position: Position,
  seed: number = 0
): Station {
  const dimensions = {
    width: 16,
    depth: 9,
    height: 4.6,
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
    type: "station",
    position,
    entryPoint,
    exitPoint,
    capacity: 80,
    occupants: [],
    seed,
    dimensions,
    entry,
    exit,
  };
}
