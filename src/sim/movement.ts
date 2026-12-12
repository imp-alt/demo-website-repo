import type { Citizen, Position } from "../core/types/index.js";
import type { NavGraph, NavNode } from "../nav/types.js";
import { findNearestNode } from "../nav/pathfinding.js";
import { findPedestrianPath } from "../nav/pedestrian.js";
import type { MovementState } from "./movement-types.js";
import { WALK_SPEED } from "./movement-types.js";

/**
 * External movement state store keyed by citizen object identity.
 * Avoids polluting the frozen Citizen interface.
 */
const movementStates = new WeakMap<Citizen, MovementState>();

/**
 * Resets movement state for a citizen so a new route is computed on the
 * next call. Call when the destination changes or the citizen is reassigned.
 */
export function resetMovement(citizen: Citizen): void {
  movementStates.delete(citizen);
}

/**
 * Advances the citizen along the navigation graph by `dt` seconds at the
 * given walk speed.
 *
 * On the first call (or after resetMovement), computes a path from the
 * citizen's nearest node to the target node. If no path exists, the citizen
 * stays put. Movement is along graph edges, not linear interpolation.
 *
 * Vertical datum invariant: simulation positions carry no terrain elevation.
 * Steering, budget consumption, and node snapping are all horizontal (XZ)
 * only — a graph node's lifted y never enters the citizen's position, so the
 * walking speed does not depend on slope and the citizen never pops between
 * node elevations. Terrain contact belongs to the render side, which samples
 * the terrain surface at the citizen's current XZ every frame; flat graphs
 * behave exactly as they always did.
 *
 * The Citizen interface has readonly fields, so this function casts to a
 * mutable internal representation to update the position.
 */
export function updateCitizenMovement(
  citizen: Citizen,
  graph: NavGraph,
  dt: number,
  targetNodeId?: string,
  walkSpeed?: number
): void {
  const speed = walkSpeed ?? WALK_SPEED;
  const mutableCitizen = citizen as { position: Position };

  let state = movementStates.get(citizen);

  // Initialize movement state if not present, or if the caller specifies a
  // target that differs from the cached route's end: a stale route would walk
  // the citizen toward a destination it has already changed.
  const cachedEnd =
    state !== undefined ? state.path[state.path.length - 1] : undefined;
  if (!state || (targetNodeId !== undefined && targetNodeId !== cachedEnd)) {
    state = initMovementState(citizen, graph, targetNodeId, speed);
    if (!state) return; // No path found — citizen stays put.
    movementStates.set(citizen, state);
  } else {
    // Update walk speed if provided.
    state.walkSpeed = speed;
  }

  // Build node map for segment traversal.
  const nodeMap = new Map<string, NavNode>();
  for (const node of graph.nodes) {
    nodeMap.set(node.id, node);
  }

  // Advance along path segments, consuming movement budget.
  let moveBudget = speed * dt;

  while (moveBudget > 0 && state.segmentIndex < state.path.length - 1) {
    const currentId = state.path[state.segmentIndex];
    const nextId = state.path[state.segmentIndex + 1];
    const currentNode = nodeMap.get(currentId);
    const nextNode = nodeMap.get(nextId);

    if (!currentNode || !nextNode) {
      // Invalid node reference — stop movement.
      return;
    }

    // Horizontal segment length: vertical node differences never steer the
    // walk, so a segment degenerate in XZ counts as zero-length here too.
    const segDist = Math.hypot(
      nextNode.position.x - currentNode.position.x,
      nextNode.position.z - currentNode.position.z
    );

    if (segDist === 0) {
      // Zero-length segment: skip to next.
      state.segmentIndex++;
      state.progress = 0;
      continue;
    }

    // Distance from citizen's current position to the next node, measured
    // horizontally: the vertical datum invariant keeps sim Y free of node
    // elevations, so slope neither steers nor slows the walk. Movement aims
    // at the node itself, not along the stored edge direction: a citizen
    // whose position is off the path line (spawn spot, teleport) must still
    // converge onto the next node instead of sliding parallel forever.
    const dx = nextNode.position.x - mutableCitizen.position.x;
    const dz = nextNode.position.z - mutableCitizen.position.z;
    const distToNext = Math.hypot(dx, dz);

    if (distToNext <= moveBudget) {
      // Reach or pass the next node: snap its horizontal position, keep the
      // citizen's own y, advance segment.
      mutableCitizen.position = {
        x: nextNode.position.x,
        y: mutableCitizen.position.y,
        z: nextNode.position.z,
      };
      state.segmentIndex++;
      state.progress = 0;
      moveBudget -= distToNext;
    } else {
      // Move toward the next node by moveBudget distance; each tick shrinks
      // the remaining distance by exactly the budget, so the segment always
      // completes and the path end is always reached.
      mutableCitizen.position = {
        x: mutableCitizen.position.x + (dx / distToNext) * moveBudget,
        y: mutableCitizen.position.y,
        z: mutableCitizen.position.z + (dz / distToNext) * moveBudget,
      };
      state.progress += moveBudget;
      moveBudget = 0;
    }
  }
}

/**
 * Backward-compatible wrapper: advances the citizen using the default
 * hardcoded target (building B entry point at z=25).
 */
export function advanceCitizen(
  citizen: Citizen,
  navGraph: NavGraph,
  dt: number
): void {
  // The reference slice uses building B's entry point as the hardcoded target.
  // Find the node nearest to that position.
  const targetPosition: Position = { x: 0, y: 0, z: 25 };
  const targetNodeId = findNearestNode(navGraph, targetPosition);

  if (!targetNodeId) return;

  updateCitizenMovement(citizen, navGraph, dt, targetNodeId);
}

/**
 * Initializes movement state for a citizen by computing a path from their
 * current position to the target. Returns null if no path exists.
 */
function initMovementState(
  citizen: Citizen,
  graph: NavGraph,
  targetNodeId: string | undefined,
  walkSpeed: number
): MovementState | null {
  const startNodeId = findNearestNode(graph, citizen.position);
  if (!startNodeId) return null;

  // If no explicit target, use the nearest node to the hardcoded target.
  let endNodeId = targetNodeId;
  if (!endNodeId) {
    const defaultTarget: Position = { x: 0, y: 0, z: 25 };
    endNodeId = findNearestNode(graph, defaultTarget);
    if (!endNodeId) return null;
  }

  if (startNodeId === endNodeId) return null;

  const path = findPedestrianPath(graph, startNodeId, endNodeId);
  if (!path || path.length < 2) return null;

  return {
    path,
    segmentIndex: 0,
    progress: 0,
    walkSpeed,
  };
}
