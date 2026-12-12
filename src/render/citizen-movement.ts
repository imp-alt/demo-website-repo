import type { Citizen } from "../core/types/index.js";
import type * as THREE from "three";

/**
 * Synchronizes a citizen mesh position with the citizen's logical position.
 *
 * Applies the same vertical offset convention used by createCitizenMesh:
 * the capsule center sits 0.8 units above ground so the bottom rests on
 * the ground plane.
 *
 * Vertical datum invariant: simulation positions carry no terrain elevation,
 * so this offset places the capsule on the flat ground these meshes live on.
 * Terrain-following placement belongs to renderers that sample the terrain
 * surface themselves (the crowd renderer lifts every instance by heightAt).
 */
export function syncCitizenMesh(citizen: Citizen, mesh: THREE.Mesh): void {
  mesh.position.set(
    citizen.position.x,
    citizen.position.y + 0.8,
    citizen.position.z
  );
}
