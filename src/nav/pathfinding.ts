import type { NavEdgeKind, NavGraph, NavNode, Position } from "./types.js";

/**
 * Euclidean distance between two positions.
 */
function distance(a: Position, b: Position): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Internal cache for computed paths, keyed by "[scope|]startId:endId". */
const pathCache = new Map<string, string[] | null>();

/**
 * Clears the path cache. Call when the navigation graph changes.
 */
export function clearPathCache(): void {
  pathCache.clear();
}

/** Options that change how a route is costed or cached. */
export interface FindPathOptions {
  /**
   * Traversal-cost multiplier per edge kind, applied to the edge length.
   * Values below 1 would break heuristic admissibility; cost hooks must
   * return at least 1 for every kind they touch. Default: plain distance.
   */
  edgeCost?: (kind: NavEdgeKind) => number;
  /**
   * Namespace for the path cache. Routes computed under different scopes
   * must never share cache entries, because their costs differ.
   */
  cacheScope?: string;
}

/**
 * Finds the shortest path between two nodes using A* with a Euclidean
 * heuristic. Results are cached by "[cacheScope|]startId:endId" key.
 *
 * Returns an array of node IDs representing the path (inclusive of start
 * and end), or null if no path exists or a node is missing.
 */
export function findPath(
  graph: NavGraph,
  startNodeId: string,
  endNodeId: string,
  options?: FindPathOptions
): string[] | null {
  const prefix =
    options?.cacheScope !== undefined ? `${options.cacheScope}|` : "";
  const cacheKey = `${prefix}${startNodeId}:${endNodeId}`;
  const cached = pathCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const result = computeAStar(graph, startNodeId, endNodeId, options?.edgeCost);
  pathCache.set(cacheKey, result);
  return result;
}

/**
 * Finds the nearest node in the navigation graph to a given position.
 * Returns the node ID, or null if the graph has no nodes.
 */
export function findNearestNode(
  graph: NavGraph,
  position: Position
): string | null {
  let nearestId: string | null = null;
  let nearestDist = Infinity;

  for (const node of graph.nodes) {
    const dist = distance(position, node.position);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestId = node.id;
    }
  }

  return nearestId;
}

/**
 * Core A* implementation. Not exported; called by findPath which handles caching.
 * `edgeCost` multiplies each edge's traversal cost by its kind's weight; the
 * Euclidean heuristic stays admissible while weights are >= 1.
 */
function computeAStar(
  graph: NavGraph,
  startNodeId: string,
  endNodeId: string,
  edgeCost?: (kind: NavEdgeKind) => number
): string[] | null {
  const nodeMap = new Map<string, NavNode>();
  for (const node of graph.nodes) {
    nodeMap.set(node.id, node);
  }

  if (!nodeMap.has(startNodeId) || !nodeMap.has(endNodeId)) {
    return null;
  }

  // Build adjacency map (bidirectional), carrying each edge's kind so the
  // caller's cost hook can weight road classes differently from walk kinds.
  const adjacency = new Map<string, { to: string; kind: NavEdgeKind }[]>();
  const addAdjacency = (from: string, to: string, kind: NavEdgeKind): void => {
    if (!adjacency.has(from)) adjacency.set(from, []);
    adjacency.get(from)!.push({ to, kind });
  };
  for (const edge of graph.edges) {
    addAdjacency(edge.from, edge.to, edge.kind);
    addAdjacency(edge.to, edge.from, edge.kind);
  }

  const startNode = nodeMap.get(startNodeId)!;
  const endNode = nodeMap.get(endNodeId)!;

  const openSet = new Set<string>([startNodeId]);
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>();
  const fScore = new Map<string, number>();

  gScore.set(startNodeId, 0);
  fScore.set(startNodeId, distance(startNode.position, endNode.position));

  while (openSet.size > 0) {
    let current = "";
    let lowestF = Infinity;

    for (const nodeId of openSet) {
      const f = fScore.get(nodeId) ?? Infinity;
      if (f < lowestF) {
        lowestF = f;
        current = nodeId;
      }
    }

    if (current === endNodeId) {
      const path = [current];
      let node = current;
      while (cameFrom.has(node)) {
        node = cameFrom.get(node)!;
        path.unshift(node);
      }
      return path;
    }

    openSet.delete(current);
    const currentNode = nodeMap.get(current)!;

    const neighbors = adjacency.get(current) ?? [];
    for (const { to: neighborId, kind } of neighbors) {
      const neighborNode = nodeMap.get(neighborId)!;
      const stepCost =
        distance(currentNode.position, neighborNode.position) *
        (edgeCost !== undefined ? edgeCost(kind) : 1);

      const tentativeG = (gScore.get(current) ?? Infinity) + stepCost;

      if (tentativeG < (gScore.get(neighborId) ?? Infinity)) {
        cameFrom.set(neighborId, current);
        gScore.set(neighborId, tentativeG);
        fScore.set(
          neighborId,
          tentativeG + distance(neighborNode.position, endNode.position)
        );
        openSet.add(neighborId);
      }
    }
  }

  return null;
}
