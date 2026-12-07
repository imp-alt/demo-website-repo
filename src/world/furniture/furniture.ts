import * as THREE from "three";
import { GEOMETRY_REUSE_RULES } from "../../render/geometry-conventions.js";
import type { RoadLayout } from "../roads-types.js";
import type { FurnitureKind, FurniturePlacement } from "./furniture-types.js";
import { placeStreetFurniture } from "./furniture-placement.js";
import { createFurnitureParts } from "./furniture-geometry.js";

/**
 * Builds one placement matrix: world position plus Y-rotation, scaled to 1.
 */
function placementMatrix(
  position: THREE.Vector3,
  rotationY: number
): THREE.Matrix4 {
  const matrix = new THREE.Matrix4();
  matrix.compose(
    position,
    new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      rotationY
    ),
    new THREE.Vector3(1, 1, 1)
  );
  return matrix;
}

/**
 * Builds the street furniture for a road layout and adds it to the scene.
 *
 * Placements are grouped by kind. A kind with at least
 * `GEOMETRY_REUSE_RULES.instanceThreshold` placements is drawn with one
 * InstancedMesh per part; smaller kinds share the part geometries across
 * regular Meshes. Every part uses palette-token materials, so no item reads
 * as a gray cube.
 *
 * @param scene - The scene to add the furniture group to.
 * @param layout - The road layout to line with furniture.
 * @param seed - Deterministic placement seed.
 * @returns The group containing all furniture, named "street-furniture".
 */
export function buildStreetFurniture(
  scene: THREE.Scene,
  layout: RoadLayout,
  seed: number
): THREE.Group {
  const group = new THREE.Group();
  group.name = "street-furniture";

  const { placements } = placeStreetFurniture(layout, seed);

  const byKind = new Map<FurnitureKind, FurniturePlacement[]>();
  for (const placement of placements) {
    let list = byKind.get(placement.kind);
    if (!list) {
      list = [];
      byKind.set(placement.kind, list);
    }
    list.push(placement);
  }

  for (const [kind, kindPlacements] of byKind) {
    const parts = createFurnitureParts(kind);
    const instanceMatrix = new THREE.Matrix4();

    if (kindPlacements.length >= GEOMETRY_REUSE_RULES.instanceThreshold) {
      // Instanced path: one InstancedMesh per part, per-instance transforms.
      for (const part of parts) {
        const instanced = new THREE.InstancedMesh(
          part.geometry,
          part.material,
          kindPlacements.length
        );
        kindPlacements.forEach((placement, index) => {
          const world = placementMatrix(
            new THREE.Vector3(
              placement.position.x,
              placement.position.y,
              placement.position.z
            ),
            placement.rotationY
          );
          instanceMatrix.copy(world).multiply(part.local);
          instanced.setMatrixAt(index, instanceMatrix);
        });
        instanced.instanceMatrix.needsUpdate = true;
        instanced.castShadow = part.castsShadow;
        group.add(instanced);
      }
    } else {
      // Shared-geometry path: Meshes referencing the same part geometries.
      for (const placement of kindPlacements) {
        const world = placementMatrix(
          new THREE.Vector3(
            placement.position.x,
            placement.position.y,
            placement.position.z
          ),
          placement.rotationY
        );
        for (const part of parts) {
          const mesh = new THREE.Mesh(part.geometry, part.material);
          mesh.applyMatrix4(world);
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
