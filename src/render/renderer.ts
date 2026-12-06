import type { SceneObjects } from "./scene.js";
import type { World } from "../sim/world.js";

/**
 * Updates the renderer to reflect the current simulation state.
 *
 * Reads the citizen's position from the world and updates the citizen mesh
 * position to match. This ensures the rendered scene stays in sync with the
 * simulation state.
 */
export function updateRenderer(objects: SceneObjects, world: World): void {
  const { citizenMesh } = objects;
  const { citizen } = world;

  // Update citizen mesh position to match simulation state.
  // The citizen's position is at ground level (y = 0), so we offset by 0.8
  // to place the capsule center above the ground (capsule total height 1.6).
  citizenMesh.position.set(
    citizen.position.x,
    citizen.position.y + 0.8,
    citizen.position.z
  );
}
