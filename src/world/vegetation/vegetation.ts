import * as THREE from "three";
import { GEOMETRY_REUSE_RULES } from "../../render/geometry-conventions.js";
import type { RoadLayout } from "../roads-types.js";
import type {
  VegetationKind,
  VegetationPlacement,
} from "./vegetation-types.js";
import { placeVegetation } from "./vegetation-placement.js";
import { createVegetationParts } from "./vegetation-geometry.js";

/**
 * Builds the vegetation for a road layout and adds it to the scene.
 *
 * Placements are grouped by kind. A kind with at least
 * `GEOMETRY_REUSE_RULES.instanceThreshold` placements is drawn with one
 * InstancedMesh per part, with per-instance scale baked into the matrices;
 * smaller kinds share the part geometries across regular Meshes. Every part
 * uses palette-token materials, so no item reads as a gray cube.
 *
 * @param scene - The scene to add the vegetation group to.
 * @param layout - The road layout to green.
 * @param seed - Deterministic placement seed.
 * @returns The group containing all vegetation, named "vegetation".
 */
export function buildVegetation(
  scene: THREE.Scene,
  layout: RoadLayout,
  seed: number
): THREE.Group {
  const group = new THREE.Group();
  group.name = "vegetation";

  const { placements } = placeVegetation(layout, seed);

  const byKind = new Map<VegetationKind, VegetationPlacement[]>();
  for (const placement of placements) {
    let list = byKind.get(placement.kind);
    if (!list) {
      list = [];
      byKind.set(placement.kind, list);
    }
    list.push(placement);
  }

  for (const [kind, kindPlacements] of byKind) {
    const parts = createVegetationParts(kind);
    const instanceMatrix = new THREE.Matrix4();
    const worldMatrix = new THREE.Matrix4();

    if (kindPlacements.length >= GEOMETRY_REUSE_RULES.instanceThreshold) {
      // Instanced path: one InstancedMesh per part, per-instance transforms
      // including the placement's scale variation.
      for (const part of parts) {
        const instanced = new THREE.InstancedMesh(
          part.geometry,
          part.material,
          kindPlacements.length
        );
        kindPlacements.forEach((placement, index) => {
          worldMatrix.compose(
            new THREE.Vector3(
              placement.position.x,
              placement.position.y,
              placement.position.z
            ),
            new THREE.Quaternion().setFromAxisAngle(
              new THREE.Vector3(0, 1, 0),
              placement.rotationY
            ),
            new THREE.Vector3(placement.scale, placement.scale, placement.scale)
          );
          instanceMatrix.copy(worldMatrix).multiply(part.local);
          instanced.setMatrixAt(index, instanceMatrix);
        });
        instanced.instanceMatrix.needsUpdate = true;
        instanced.castShadow = part.castsShadow;
        group.add(instanced);
      }
    } else {
      // Shared-geometry path: Meshes referencing the same part geometries,
      // with the placement's scale variation applied to each mesh.
      for (const placement of kindPlacements) {
        worldMatrix.compose(
          new THREE.Vector3(
            placement.position.x,
            placement.position.y,
            placement.position.z
          ),
          new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 1, 0),
            placement.rotationY
          ),
          new THREE.Vector3(placement.scale, placement.scale, placement.scale)
        );
        for (const part of parts) {
          const mesh = new THREE.Mesh(part.geometry, part.material);
          mesh.applyMatrix4(worldMatrix);
          mesh.matrixAutoUpdate = false;
          mesh.castShadow = part.castsShadow;
          group.add(mesh);
        }
      }
    }
  }

  scene.add(group);
  return group;
}
