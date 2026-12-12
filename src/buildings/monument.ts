import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { Monument, MonumentDesignId } from "./monument-types.js";
import { MONUMENT_DESIGNS } from "./monument-types.js";
import { hashSeed } from "./variants/seeded.js";

/**
 * Total mesh height per design, in world units. The plaza pad and stepped
 * base are shared; the design selects both the silhouette and how tall the
 * landmark stands, so an obelisk reads above the rooftops while a statue
 * group stays human-scale.
 */
const DESIGN_HEIGHTS: Readonly<Record<MonumentDesignId, number>> = {
  obelisk: 11,
  column: 9.5,
  statue: 7.5,
  monolith: 8.5,
};

/** Plaza footprint shared by every design; mirrored in W3's footprint table. */
const PLAZA_WIDTH = 8;
const PLAZA_DEPTH = 8;

/**
 * Selects the monument design for a seed. Adjacent seeds pick different
 * designs: the hash spreads consecutive placement ids across the design
 * list instead of walking it in order.
 */
export function monumentDesignFor(seed: number): MonumentDesignId {
  return MONUMENT_DESIGNS[hashSeed(seed) % MONUMENT_DESIGNS.length];
}

/**
 * Creates a monument / town-square landmark entity.
 *
 * The monument satisfies the frozen `Building` interface (type="civic") and
 * adds the seeded design id, physical dimensions for the mesh generator,
 * and S4 entry/exit descriptors. Capacity carries how many people the plaza
 * holds at once — a gathering spot, not a housed facility.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the plaza edge, following the
 * convention in `src/core/types/position.ts`. The same points are exposed
 * as S4 `BuildingEntryPoint` descriptors so the navigation graph can
 * register them.
 *
 * @param id - Unique identifier for the monument.
 * @param position - World-space position (center of the plaza).
 * @param capacity - Visitor capacity (people the plaza holds at once).
 * @param seed - Seed selecting the design and procedural variation.
 */
export function createMonument(
  id: string,
  position: Position,
  capacity: number,
  seed: number = 0
): Monument {
  const design = monumentDesignFor(seed);
  const dimensions = {
    width: PLAZA_WIDTH,
    depth: PLAZA_DEPTH,
    height: DESIGN_HEIGHTS[design],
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
    design,
    dimensions,
    entry,
    exit,
  };
}
