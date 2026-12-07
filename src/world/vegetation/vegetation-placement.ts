import type { Position } from "../../core/types/index.js";
import type {
  RoadLayout,
  RoadSegment,
  Intersection,
  Crossing,
} from "../roads-types.js";
import type {
  VegetationLayout,
  VegetationPlacement,
} from "./vegetation-types.js";

/** Distance between tree slots along a road segment. */
const TREE_SPACING = 8;

/** Tree offset beyond the road half-width (outside the furniture strip). */
const TREE_OFFSET = 4.5;

/** Bush offset beyond the road half-width (verge strip, inside the trees). */
const BUSH_OFFSET = 2.2;

/** Bush placement radius around an intersection centre; beyond the
 * exclusion square (half-width + margin) along its diagonal. */
const INTERSECTION_BUSH_RADIUS = 4.7;

/** Exclusion radius added to intersection/crossing half-extents. */
const EXCLUSION_MARGIN = 1.2;

/**
 * Deterministic 32-bit hash of a seed mixed with slot coordinates,
 * following the FNV-1a variant used by the building variant modules.
 */
function hashSeed(seed: number, a: number, b: number): number {
  let h = (seed ^ (a * 2654435761) ^ (b * 40503)) >>> 0;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = (h >> 16) ^ h;
  return h >>> 0;
}

/**
 * True when a candidate position falls inside an exclusion zone: near an
 * intersection centre or on a crossing, so vegetation never blocks a junction.
 */
function isExcluded(
  position: Position,
  intersections: readonly Intersection[],
  crossings: readonly Crossing[]
): boolean {
  for (const intersection of intersections) {
    const half = intersection.width / 2 + EXCLUSION_MARGIN;
    const dx = Math.abs(position.x - intersection.position.x);
    const dz = Math.abs(position.z - intersection.position.z);
    if (dx < half && dz < half) {
      return true;
    }
  }
  for (const crossing of crossings) {
    const radius = crossing.width / 2 + EXCLUSION_MARGIN;
    if (
      Math.hypot(
        position.x - crossing.position.x,
        position.z - crossing.position.z
      ) < radius
    ) {
      return true;
    }
  }
  return false;
}

/** Builds one tree placement for a segment slot, or null when excluded. */
function treePlacement(
  seed: number,
  segmentIndex: number,
  slot: number,
  segment: RoadSegment,
  layout: RoadLayout
): VegetationPlacement | null {
  const from = segment.fromPosition;
  const to = segment.toPosition;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.001) {
    return null;
  }

  const h = hashSeed(seed, segmentIndex, slot * 11 + 5);
  const slotCount = Math.max(1, Math.floor(length / TREE_SPACING));
  // Keep trees off the exact segment ends so they clear corner furniture.
  const t = 0.12 + ((slot + 0.5) / slotCount) * 0.76;
  const jitter = ((h % 100) / 100 - 0.5) * 0.06;

  const nx = dz / length;
  const nz = -dx / length;
  const side = (h >> 8) & 1 ? 1 : -1;

  const tt = Math.max(0.02, Math.min(0.98, t + jitter));
  const position: Position = {
    x: from.x + tt * dx + nx * TREE_OFFSET * side,
    y: 0,
    z: from.z + tt * dz + nz * TREE_OFFSET * side,
  };

  if (isExcluded(position, layout.intersections, layout.crossings)) {
    return null;
  }

  return {
    kind: "tree",
    position,
    rotationY: ((h >> 16) % 360) * (Math.PI / 180),
    scale: 0.8 + ((h >> 20) % 51) / 100,
  };
}

/** Builds one bush placement for a segment slot, or null when excluded. */
function bushPlacement(
  seed: number,
  segmentIndex: number,
  slot: number,
  segment: RoadSegment,
  layout: RoadLayout
): VegetationPlacement | null {
  const from = segment.fromPosition;
  const to = segment.toPosition;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.001) {
    return null;
  }

  const h = hashSeed(seed, segmentIndex, slot * 13 + 9);
  // Bushes cluster near the segment ends (entrances and corners).
  const nearStart = slot % 2 === 0;
  const t = nearStart
    ? 0.06 + ((h % 40) / 100) * 0.1
    : 0.94 - ((h % 40) / 100) * 0.1;

  const nx = dz / length;
  const nz = -dx / length;
  const side = (h >> 8) & 1 ? 1 : -1;

  const position: Position = {
    x: from.x + t * dx + nx * BUSH_OFFSET * side,
    y: 0,
    z: from.z + t * dz + nz * BUSH_OFFSET * side,
  };

  if (isExcluded(position, layout.intersections, layout.crossings)) {
    return null;
  }

  return {
    kind: "bush",
    position,
    rotationY: ((h >> 16) % 360) * (Math.PI / 180),
    scale: 0.85 + ((h >> 20) % 41) / 100,
  };
}

/**
 * Places vegetation along the road network deterministically from a seed.
 * Trees stand on the grass verge beyond the furniture strip at seeded
 * intervals; bushes cluster near segment ends and intersections. Road
 * surfaces, intersections, and crossings are excluded.
 *
 * @param layout - The road layout to green.
 * @param seed - Deterministic seed; the same seed always yields the same layout.
 * @returns The vegetation placements for the layout.
 */
export function placeVegetation(
  layout: RoadLayout,
  seed: number
): VegetationLayout {
  const placements: VegetationLayout["placements"] = [];

  layout.segments.forEach((segment, segmentIndex) => {
    const length = Math.hypot(
      segment.toPosition.x - segment.fromPosition.x,
      segment.toPosition.z - segment.fromPosition.z
    );

    const treeSlots = Math.max(1, Math.floor(length / TREE_SPACING));
    for (let slot = 0; slot < treeSlots; slot++) {
      const placement = treePlacement(
        seed,
        segmentIndex,
        slot,
        segment,
        layout
      );
      if (placement) {
        placements.push(placement);
      }
    }

    const bushSlots = Math.max(2, Math.floor(length / 12));
    for (let slot = 0; slot < bushSlots; slot++) {
      const placement = bushPlacement(
        seed,
        segmentIndex,
        slot,
        segment,
        layout
      );
      if (placement) {
        placements.push(placement);
      }
    }
  });

  // Bushes at intersections, offset diagonally so they miss the road corridor.
  layout.intersections.forEach((intersection, intersectionIndex) => {
    for (let i = 0; i < 2; i++) {
      const h = hashSeed(seed, 1000 + intersectionIndex, i);
      const quadrant = (h % 4) + i * 2;
      const angle = (quadrant * Math.PI) / 2 + Math.PI / 4;
      const position: Position = {
        x: intersection.position.x + Math.cos(angle) * INTERSECTION_BUSH_RADIUS,
        y: 0,
        z: intersection.position.z + Math.sin(angle) * INTERSECTION_BUSH_RADIUS,
      };
      if (isExcluded(position, layout.intersections, layout.crossings)) {
        continue;
      }
      placements.push({
        kind: "bush",
        position,
        rotationY: ((h >> 16) % 360) * (Math.PI / 180),
        scale: 0.85 + ((h >> 20) % 41) / 100,
      });
    }
  });

  return { placements };
}
