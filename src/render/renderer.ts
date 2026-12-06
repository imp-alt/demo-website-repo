import type { SceneObjects } from "./scene.js";
import type { World } from "../sim/world.js";
import { syncCitizenMesh } from "./citizen-movement.js";

/**
 * Updates the renderer to reflect the current simulation state.
 *
 * Reads the citizen's position from the world and updates the citizen mesh
 * position to match via syncCitizenMesh.
 */
export function updateRenderer(objects: SceneObjects, world: World): void {
  const { citizenMesh } = objects;
  const { citizen } = world;

  syncCitizenMesh(citizen, citizenMesh);
}
