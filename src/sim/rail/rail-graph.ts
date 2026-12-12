import type { Position } from "../../core/types/index.js";

/** Options for aligning a rail leg over the terrain. */
export interface RailAlignmentOptions {
  /**
   * True when `(x, z)` is ground a track may cross; absence means every
   * point counts as passable and legs stay straight. Water and other
   * impassable cells are what the detour routing exists to avoid.
   */
  readonly isPassable?: (x: number, z: number) => boolean;
  /** Sampling stride along a candidate track, in world units; default 4. */
  readonly sampleStep?: number;
  /** Lateral clearance a detour waypoint keeps past the blocked stretch; default 10. */
  readonly detourClearance?: number;
}

/** The XZ length of a polyline, in world units. */
export function railPathLength(path: readonly Position[]): number {
  let total = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    total += Math.hypot(path[i + 1].x - path[i].x, path[i + 1].z - path[i].z);
  }
  return total;
}

/**
 * Builds one track polyline per consecutive station pair. A leg whose whole
 * span is passable stays a straight two-point segment; a leg crossing
 * impassable cells gains a single waypoint routed around the blocked
 * stretch. Terrain is advisory: when no detour clears, the leg stays
 * straight rather than failing the network. Deterministic — fixed sampling
 * order, no randomness.
 */
export function buildRailPaths(
  stationPositions: readonly Position[],
  options: RailAlignmentOptions = {}
): Position[][] {
  const paths: Position[][] = [];
  for (let i = 0; i + 1 < stationPositions.length; i++) {
    paths.push(alignLeg(stationPositions[i], stationPositions[i + 1], options));
  }
  return paths;
}

/**
 * Aligns one leg between two stations: returns the full polyline including
 * both endpoints, with zero or one interior detour waypoint.
 */
export function alignLeg(
  from: Position,
  to: Position,
  options: RailAlignmentOptions = {}
): Position[] {
  const waypoints = routeAroundBlocked(from, to, options);
  return [from, ...waypoints, to];
}

/**
 * Finds the interior waypoint that routes `from → to` around impassable
 * ground, or an empty list when the leg is clear or no detour works.
 */
function routeAroundBlocked(
  from: Position,
  to: Position,
  options: RailAlignmentOptions
): Position[] {
  const { isPassable } = options;
  if (!isPassable) {
    return [];
  }
  const step = options.sampleStep ?? 4;
  const clearance = options.detourClearance ?? 10;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  if (length === 0) {
    return [];
  }

  // Sample the interior of the straight leg; collect the longest contiguous
  // blocked run, which is the stretch the detour has to clear.
  const samples = Math.max(2, Math.ceil(length / step));
  let blockedStart = -1;
  let blockedEnd = -1;
  let runStart = -1;
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const x = from.x + dx * t;
    const z = from.z + dz * t;
    const blocked = !isPassable(x, z);
    if (blocked && runStart === -1) {
      runStart = i;
    }
    if ((!blocked || i === samples - 1) && runStart !== -1) {
      const end = blocked ? i : i - 1;
      if (blockedEnd === -1 || end - runStart > blockedEnd - blockedStart) {
        blockedStart = runStart;
        blockedEnd = end;
      }
      runStart = -1;
    }
  }
  if (blockedStart === -1) {
    return [];
  }

  // One waypoint beside the middle of the blocked run, pushed perpendicular
  // to the leg by half its width plus the clearance. Wider offsets are the
  // fallback when a river bends or the first guess still lands on water.
  const midT = (blockedStart + blockedEnd + 1) / 2 / samples;
  const midX = from.x + dx * midT;
  const midZ = from.z + dz * midT;
  const perpX = -dz / length;
  const perpZ = dx / length;
  const halfRun = ((blockedEnd - blockedStart + 1) / samples) * (length / 2);
  for (const scale of [1, 1.6, 2.4]) {
    const offset = halfRun + clearance * scale;
    for (const side of [1, -1]) {
      const waypoint: Position = {
        x: midX + perpX * offset * side,
        y: 0,
        z: midZ + perpZ * offset * side,
      };
      if (
        segmentIsPassable(from, waypoint, isPassable, step) &&
        segmentIsPassable(waypoint, to, isPassable, step)
      ) {
        return [waypoint];
      }
    }
  }
  return [];
}

/** True when every sample along `a → b` reads as passable. */
function segmentIsPassable(
  a: Position,
  b: Position,
  isPassable: (x: number, z: number) => boolean,
  step: number
): boolean {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const samples = Math.max(1, Math.ceil(length / step));
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    if (!isPassable(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) {
      return false;
    }
  }
  return true;
}
