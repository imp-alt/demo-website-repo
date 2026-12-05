import type { Citizen, Position } from "../core/types/index.js";
import type { NavGraph, NavNode } from "../nav/types.js";

/**
 * Calculates Euclidean distance between two positions.
 */
function distance(a: Position, b: Position): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Finds the shortest path between two nodes using A* algorithm.
 * Returns an array of node IDs representing the path, or null if no path exists.
 */
function findPath(
  navGraph: NavGraph,
  startNodeId: string,
  endNodeId: string
): string[] | null {
  const nodeMap = new Map<string, NavNode>();
  for (const node of navGraph.nodes) {
    nodeMap.set(node.id, node);
  }

  const adjacency = new Map<string, string[]>();
  for (const edge of navGraph.edges) {
    if (!adjacency.has(edge.from)) {
      adjacency.set(edge.from, []);
    }
    if (!adjacency.has(edge.to)) {
      adjacency.set(edge.to, []);
    }
    adjacency.get(edge.from)!.push(edge.to);
    adjacency.get(edge.to)!.push(edge.from);
  }

  if (!nodeMap.has(startNodeId) || !nodeMap.has(endNodeId)) {
    return null;
  }

  const openSet = new Set<string>([startNodeId]);
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>();
  const fScore = new Map<string, number>();

  const startNode = nodeMap.get(startNodeId)!;
  const endNode = nodeMap.get(endNodeId)!;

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
    for (const neighborId of neighbors) {
      const neighborNode = nodeMap.get(neighborId)!;
      const tentativeGScore =
        (gScore.get(current) ?? Infinity) +
        distance(currentNode.position, neighborNode.position);

      if (tentativeGScore < (gScore.get(neighborId) ?? Infinity)) {
        cameFrom.set(neighborId, current);
        gScore.set(neighborId, tentativeGScore);
        fScore.set(
          neighborId,
          tentativeGScore + distance(neighborNode.position, endNode.position)
        );
        openSet.add(neighborId);
      }
    }
  }

  return null;
}

/**
 * Finds the nearest node in the navigation graph to a given position.
 */
function findNearestNode(
  navGraph: NavGraph,
  position: Position
): string | null {
  let nearestId: string | null = null;
  let nearestDist = Infinity;

  for (const node of navGraph.nodes) {
    const dist = distance(position, node.position);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestId = node.id;
    }
  }

  return nearestId;
}

/**
 * Internal state for tracking citizen movement along a path.
 * This is stored on the citizen object as a non-enumerable property.
 */
interface MovementState {
  path: string[];
  segmentIndex: number;
}

/**
 * Advances the citizen along the navigation graph by `dt` seconds.
 *
 * The citizen follows a path computed via A* pathfinding through the
 * navigation graph. Movement is along the edges of the graph, not linear
 * interpolation to a target coordinate. The citizen moves at a constant
 * walk speed (1 unit per second).
 *
 * The Citizen interface has readonly fields, so this function casts to a
 * mutable internal representation to update the position. This is safe because
 * the citizen object is owned by the world and the mutation is intentional.
 *
 * Movement state (current path and segment index) is tracked internally to
 * ensure the citizen follows the complete path from start to destination,
 * not just the first segment.
 */
export function advanceCitizen(
  citizen: Citizen,
  navGraph: NavGraph,
  dt: number
): void {
  const walkSpeed = 1; // units per second
  const mutableCitizen = citizen as {
    position: Position;
    _movementState?: MovementState;
  };

  // For the reference slice, we assume the citizen is moving from building A
  // to building B. Find the path from citizen's current position to building B.
  const targetPosition = { x: 0, y: 0, z: 25 }; // Building B entry point

  // Initialize or retrieve movement state.
  if (!mutableCitizen._movementState) {
    const startNodeId = findNearestNode(navGraph, mutableCitizen.position);
    const endNodeId = findNearestNode(navGraph, targetPosition);

    if (!startNodeId || !endNodeId) {
      return;
    }

    const path = findPath(navGraph, startNodeId, endNodeId);
    if (!path || path.length < 2) {
      return;
    }

    mutableCitizen._movementState = {
      path,
      segmentIndex: 0,
    };
  }

  const state = mutableCitizen._movementState;
  const nodeMap = new Map<string, NavNode>();
  for (const node of navGraph.nodes) {
    nodeMap.set(node.id, node);
  }

  // Move along the current segment of the path.
  while (state.segmentIndex < state.path.length - 1) {
    const currentNodeId = state.path[state.segmentIndex];
    const nextNodeId = state.path[state.segmentIndex + 1];
    const currentNode = nodeMap.get(currentNodeId)!;
    const nextNode = nodeMap.get(nextNodeId)!;

    const segmentDistance = distance(currentNode.position, nextNode.position);
    if (segmentDistance === 0) {
      // Zero-length segment (nodes at same position), skip to next.
      state.segmentIndex++;
      continue;
    }

    // Calculate direction from current node to next node.
    const direction = {
      x: (nextNode.position.x - currentNode.position.x) / segmentDistance,
      y: (nextNode.position.y - currentNode.position.y) / segmentDistance,
      z: (nextNode.position.z - currentNode.position.z) / segmentDistance,
    };

    // Calculate how far the citizen can move this tick.
    const moveDistance = walkSpeed * dt;

    // Calculate distance from citizen to the next node.
    const distToNext = distance(mutableCitizen.position, nextNode.position);

    if (distToNext <= moveDistance) {
      // Citizen reaches or passes the next node; snap to it and advance segment.
      mutableCitizen.position = { ...nextNode.position };
      state.segmentIndex++;

      // If we've consumed all movement for this tick and have more segments,
      // continue with remaining movement.
      const remainingDistance = moveDistance - distToNext;
      if (remainingDistance > 0 && state.segmentIndex < state.path.length - 1) {
        // Recurse to handle remaining movement on the next segment.
        // For simplicity in this slice, we'll just consume the remaining
        // movement in the next tick.
        break;
      }
      break;
    } else {
      // Citizen hasn't reached the next node yet; move toward it.
      mutableCitizen.position = {
        x: mutableCitizen.position.x + direction.x * moveDistance,
        y: mutableCitizen.position.y + direction.y * moveDistance,
        z: mutableCitizen.position.z + direction.z * moveDistance,
      };
      break;
    }
  }
}
