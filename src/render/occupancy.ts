import type * as THREE from "three";
import type { Citizen } from "../core/types/index.js";
import type { OccupancyTracker } from "../sim/occupancy.js";
import { syncCitizenMesh } from "./citizen-movement.js";

/**
 * Pairs a citizen with the mesh that represents them in the scene.
 */
export interface CitizenMeshPair {
  readonly citizen: Citizen;
  readonly mesh: THREE.Mesh;
}

/**
 * Synchronizes citizen mesh visibility with occupancy: a mesh is hidden
 * while its citizen is inside a building and shown otherwise.
 *
 * Mesh position is kept in sync with the citizen's logical position on
 * every call, so a mesh that reappears after an exit is already at the
 * citizen's current position — no desync between simulation and render.
 * Occupancy truth comes from the tracker, never from the frozen Building
 * entity, so the renderer only reads simulation state.
 */
export function syncOccupancyMeshes(
  pairs: readonly CitizenMeshPair[],
  tracker: OccupancyTracker
): void {
  for (const pair of pairs) {
    syncCitizenMesh(pair.citizen, pair.mesh);
    pair.mesh.visible = !tracker.isOccupied(pair.citizen.id);
  }
}
