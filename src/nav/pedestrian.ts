import { findPath } from "./pathfinding.js";
import { isRoadEdgeKind } from "./types.js";
import type { NavEdgeKind, NavGraph } from "./types.js";

/**
 * Traversal-cost multiplier applied to vehicle road-class edges when a
 * pedestrian routes. Walk kinds (sidewalk, crossing, door) cost plain
 * distance; a road edge costs its length times this multiplier, so the
 * router only steps onto the roadway where no sidewalk route reaches —
 * bridges, crossings' road anchors, and stretches without pavement.
 */
export const PEDESTRIAN_ROAD_COST_MULTIPLIER = 64;

/** Edge kinds that carry pedestrians off the roadway. */
const WALK_EDGE_KINDS: readonly NavEdgeKind[] = [
  "sidewalk",
  "crossing",
  "door",
];

/** True when an edge kind is part of the pedestrian walk surface. */
export function isWalkSurfaceKind(kind: NavEdgeKind): boolean {
  return WALK_EDGE_KINDS.includes(kind);
}

/**
 * Pedestrian traversal cost for an edge kind: plain distance on walk
 * surfaces, heavily penalized on vehicle road classes. Weights stay >= 1 so
 * the Euclidean heuristic remains admissible.
 */
export function pedestrianEdgeCost(kind: NavEdgeKind): number {
  return isRoadEdgeKind(kind) ? PEDESTRIAN_ROAD_COST_MULTIPLIER : 1;
}

/**
 * Routes a citizen between two navigation nodes along the pedestrian
 * preference: sidewalks and crossings whenever they reach, road edges only
 * as fallback. Cached under the "pedestrian" scope so results never mix
 * with default-mode entries in the shared path cache.
 *
 * Returns the node-ID path (inclusive of start and end), or null when the
 * nodes are missing or unreachable.
 */
export function findPedestrianPath(
  graph: NavGraph,
  startNodeId: string,
  endNodeId: string
): string[] | null {
  return findPath(graph, startNodeId, endNodeId, {
    edgeCost: pedestrianEdgeCost,
    cacheScope: "pedestrian",
  });
}
