import type { Rng } from "./rng.js";
import type { GeneratedBlock } from "./types.js";

/** Axis-aligned ground footprint of a building kind, in world units. */
export interface Footprint {
  /** Extent along the building's local X (facade width). */
  readonly width: number;
  /** Extent along the building's local Z (facade depth). */
  readonly depth: number;
}

/** Ground-level bounding box occupied by one placed building footprint. */
export interface GroundBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/**
 * Footprint sizes mirrored from the `src/buildings` factories, so a slot is
 * only accepted when its real mesh fits without touching another. The table
 * must be updated whenever a factory changes its dimensions.
 */
const FOOTPRINTS: Readonly<Record<string, Footprint>> = {
  house: { width: 4, depth: 4 },
  grocery: { width: 10, depth: 7 },
  office: { width: 8, depth: 6 },
  restaurant: { width: 8, depth: 6 },
  factory: { width: 10, depth: 8 },
  warehouse: { width: 12, depth: 9 },
  school: { width: 12, depth: 8 },
  medical: { width: 11, depth: 8 },
  recreation: { width: 14, depth: 9 },
  waste: { width: 13, depth: 9 },
  transit: { width: 12, depth: 7 },
  // Rail platform hall: longer and deeper than a bus shelter so the gable
  // canopy and ticket wing clear their neighbours.
  station: { width: 16, depth: 9 },
  // Depot and utility-office variants differ; keep the larger envelope so
  // whichever variant lands still clears its neighbours.
  municipal: { width: 15, depth: 10 },
  // Village barnyard: wider than a house, shallower than a warehouse.
  farm: { width: 10, depth: 8 },
  // Landmarks: plaza pad, fairground apron, and animal grounds.
  monument: { width: 8, depth: 8 },
  "ferris-wheel": { width: 12, depth: 8 },
  zoo: { width: 14, depth: 9 },
};

/**
 * Conservative default for unknown kinds: at least as large as every current
 * footprint, so a definition may add kinds before their entry exists here
 * without silently allowing overlaps.
 */
const FALLBACK_FOOTPRINT: Footprint = { width: 15, depth: 10 };

/** Ground clearance kept between two footprints, so walls never touch. */
export const FOOTPRINT_CLEARANCE = 1;

/** Minimum centre separation for extra copies of an institution kind. */
export const MIN_INSTITUTION_SEPARATION = 48;

/**
 * Per-kind cap on how many copies one generated city may hold. Medical care
 * is unique per settlement by default; raising a cap here is what lets a
 * definition allow more, and the separation rule then applies to the extras.
 * Marquee landmarks (ferris wheel, zoo) are city-scale anchors, so one copy
 * each keeps them special; monuments stay uncapped as small character.
 */
const INSTITUTION_LIMITS: Readonly<Record<string, number>> = {
  medical: 1,
  "ferris-wheel": 1,
  zoo: 1,
};

/** Returns the ground footprint of a building kind, falling back safely. */
export function buildingFootprint(type: string): Footprint {
  return FOOTPRINTS[type] ?? FALLBACK_FOOTPRINT;
}

/** Facade-facing orientations by block edge index, as Y rotations in radians.
 *
 * Edge convention (shared with the placement loop in `generate.ts`): edge 0
 * lines the low-Z street with the facade facing north, edge 1 the high-Z
 * street facing south, edge 2 the low-X street facing west, edge 3 the high-X
 * street facing east.
 */
const FACADE_ORIENTATION_BY_EDGE: readonly number[] = [
  Math.PI,
  0,
  -Math.PI / 2,
  Math.PI / 2,
];

/** Orientation (Y rotation, radians) for a building lining the given edge. */
export function orientationForEdge(edge: number): number {
  if (!Number.isInteger(edge) || edge < 0 || edge >= 4) {
    throw new Error(`Block edge must be 0..3, got ${String(edge)}`);
  }
  return FACADE_ORIENTATION_BY_EDGE[edge];
}

/** Half-extents of a footprint after rotating about the vertical axis. */
function rotatedHalfExtents(
  footprint: Footprint,
  orientation: number
): { x: number; z: number } {
  const cos = Math.abs(Math.cos(orientation));
  const sin = Math.abs(Math.sin(orientation));
  return {
    x: (footprint.width / 2) * cos + (footprint.depth / 2) * sin,
    z: (footprint.width / 2) * sin + (footprint.depth / 2) * cos,
  };
}

/** World-space box covered by one placed building footprint. */
export function footprintBox(
  position: { x: number; z: number },
  type: string,
  orientation: number
): GroundBox {
  const half = rotatedHalfExtents(buildingFootprint(type), orientation);
  return {
    minX: position.x - half.x,
    maxX: position.x + half.x,
    minZ: position.z - half.z,
    maxZ: position.z + half.z,
  };
}

/** True when two boxes intersect with less than `clearance` between them. */
export function footprintsOverlap(
  a: GroundBox,
  b: GroundBox,
  clearance = FOOTPRINT_CLEARANCE
): boolean {
  return (
    a.minX - clearance < b.maxX &&
    a.maxX + clearance > b.minX &&
    a.minZ - clearance < b.maxZ &&
    a.maxZ + clearance > b.minZ
  );
}

/** One already-placed building, as tracked for institution uniqueness. */
export interface PlacementRecord {
  readonly type: string;
  readonly x: number;
  readonly z: number;
  readonly blockRow: number;
  readonly blockColumn: number;
}

/** Cap on how many copies of an institution kind one city may hold. */
export function institutionLimit(type: string): number | undefined {
  return INSTITUTION_LIMITS[type];
}

/**
 * Whether one more copy of an institution kind may be placed: under the kind's
 * per-city cap, and — once duplicates are allowed — each existing copy sits in
 * a different block at least `MIN_INSTITUTION_SEPARATION` away, so institutions
 * serve distinct neighbourhoods instead of stacking into one duplicate cluster.
 * Non-institution kinds are unconstrained.
 */
export function allowsPlacement(
  candidate: PlacementRecord,
  placed: readonly PlacementRecord[]
): boolean {
  const limit = institutionLimit(candidate.type);
  if (limit === undefined) {
    return true;
  }
  const sameType = placed.filter((record) => record.type === candidate.type);
  if (sameType.length >= limit) {
    return false;
  }
  return sameType.every(
    (record) =>
      !(
        record.blockRow === candidate.blockRow &&
        record.blockColumn === candidate.blockColumn
      ) &&
      Math.hypot(record.x - candidate.x, record.z - candidate.z) >=
        MIN_INSTITUTION_SEPARATION
  );
}

/** Keep-out margin inside a block edge so footprints clear the verge. */
const EDGE_MARGIN = 3;

/** Picks one coordinate across [lo, hi], or centres when the span is invalid. */
function pickAlong(rand: Rng, lo: number, hi: number): number {
  return hi >= lo ? rand.nextFloat(lo, hi) : (lo + hi) / 2;
}

/**
 * One seeded position for a building lining the given block edge, drawn so the
 * whole rotated footprint stays inside the block bounds plus `EDGE_MARGIN`.
 * A block too tight for the footprint degrades deterministically to the centre
 * of its remaining span instead of consuming draws it cannot place.
 */
export function candidatePosition(
  block: GeneratedBlock,
  edge: number,
  footprint: Footprint,
  orientation: number,
  rand: Rng
): { x: number; z: number } {
  const half = rotatedHalfExtents(footprint, orientation);
  const alongX = edge < 2;
  const low = edge % 2 === 0;
  const fixed = alongX
    ? low
      ? block.minZ + EDGE_MARGIN + half.z
      : block.maxZ - EDGE_MARGIN - half.z
    : low
      ? block.minX + EDGE_MARGIN + half.x
      : block.maxX - EDGE_MARGIN - half.x;
  const slideLo = alongX
    ? block.minX + EDGE_MARGIN + half.x
    : block.minZ + EDGE_MARGIN + half.z;
  const slideHi = alongX
    ? block.maxX - EDGE_MARGIN - half.x
    : block.maxZ - EDGE_MARGIN - half.z;
  return alongX
    ? { x: pickAlong(rand, slideLo, slideHi), z: fixed }
    : { x: fixed, z: pickAlong(rand, slideLo, slideHi) };
}
