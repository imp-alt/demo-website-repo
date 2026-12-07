import type { Position } from "../../core/types/index.js";
import type {
  RoadLayout,
  RoadSegment,
  Intersection,
  Crossing,
} from "../roads-types.js";
import type {
  FurnitureKind,
  FurnitureLayout,
  FurniturePlacement,
} from "./furniture-types.js";

/** Distance between furniture slots along a road segment. */
const SLOT_SPACING = 5;

/** Extra offset beyond the road half-width where furniture stands. */
const VERGE_MARGIN = 1.4;

/** Exclusion radius added to intersection/crossing half-extents. */
const EXCLUSION_MARGIN = 1.5;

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
 * intersection centre or on a crossing, so furniture never blocks a junction.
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

/** Picks a furniture kind for a slot: streetlights on a regular cadence, the rest hashed. */
function pickKind(
  seed: number,
  segmentIndex: number,
  slot: number
): FurnitureKind {
  const h = hashSeed(seed, segmentIndex, slot);
  if (slot % 2 === 0) {
    return "streetlight";
  }
  switch (h % 10) {
    case 0:
    case 1:
    case 2:
      return "bench";
    case 3:
    case 4:
      return "sign";
    case 5:
    case 6:
      return "bin";
    default:
      return "fence";
  }
}

/** Builds one placement for a segment slot, or null when it would be excluded. */
function slotPlacement(
  seed: number,
  segmentIndex: number,
  slot: number,
  segment: RoadSegment,
  layout: RoadLayout
): FurniturePlacement | null {
  const from = segment.fromPosition;
  const to = segment.toPosition;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.001) {
    return null;
  }

  const h = hashSeed(seed, segmentIndex, slot * 7 + 3);
  const t =
    slot === 0 && length < SLOT_SPACING
      ? 0.5
      : slot / Math.max(1, Math.floor(length / SLOT_SPACING));
  const jitter = ((h % 100) / 100 - 0.5) * SLOT_SPACING * 0.4;
  const tt = Math.max(0.05, Math.min(0.95, t + jitter / length));

  const nx = dz / length;
  const nz = -dx / length;
  const side = (h >> 8) & 1 ? 1 : -1;
  const offset = segment.width / 2 + VERGE_MARGIN;

  const centerX = from.x + tt * dx;
  const centerZ = from.z + tt * dz;
  const position: Position = {
    x: centerX + nx * offset * side,
    y: 0,
    z: centerZ + nz * offset * side,
  };

  if (isExcluded(position, layout.intersections, layout.crossings)) {
    return null;
  }

  const kind = pickKind(seed, segmentIndex, slot);
  let rotationY: number;
  if (kind === "fence") {
    // Fence panels run parallel to the road.
    rotationY = Math.atan2(dx, dz);
  } else {
    // Other items face the road: local +Z points at the centreline.
    rotationY = Math.atan2(-nx * side, -nz * side);
  }

  return { kind, position, rotationY };
}

/**
 * Places street furniture along the road network deterministically from a
 * seed. Items stand on the verge just outside the road surface, on a regular
 * cadence with hashed kind selection, avoiding intersections and crossings.
 *
 * @param layout - The road layout to line with furniture.
 * @param seed - Deterministic seed; the same seed always yields the same layout.
 * @returns The furniture placements for the layout.
 */
export function placeStreetFurniture(
  layout: RoadLayout,
  seed: number
): FurnitureLayout {
  const placements: FurniturePlacement[] = [];

  layout.segments.forEach((segment, segmentIndex) => {
    const length = Math.hypot(
      segment.toPosition.x - segment.fromPosition.x,
      segment.toPosition.z - segment.fromPosition.z
    );
    const slotCount = Math.max(1, Math.floor(length / SLOT_SPACING));

    for (let slot = 0; slot < slotCount; slot++) {
      const placement = slotPlacement(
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

  return { placements };
}
