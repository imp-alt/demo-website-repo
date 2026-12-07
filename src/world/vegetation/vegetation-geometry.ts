import * as THREE from "three";
import { trunkMaterial, vegetationMaterial } from "../../render/materials.js";
import type { VegetationKind } from "./vegetation-types.js";

/** One part of a vegetation template: geometry, material, and local transform. */
export interface VegetationPart {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
  readonly local: THREE.Matrix4;
  readonly castsShadow: boolean;
}

/** Composes a local transform matrix from position, scale, and Y-rotation. */
function localTransform(
  x: number,
  y: number,
  z: number,
  scale: number,
  rotationY = 0
): THREE.Matrix4 {
  const matrix = new THREE.Matrix4();
  matrix.compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      rotationY
    ),
    new THREE.Vector3(scale, scale, scale)
  );
  return matrix;
}

/**
 * Returns the part definitions for one vegetation kind in local space:
 * the origin sits at ground level. Trees combine a warm brown trunk with
 * fresh green foliage and bushes a foliage blob over a trunk stub, so every
 * kind uses at least two palette colours (no gray cubes).
 *
 * Geometries are created fresh per call; callers share them across instances.
 */
export function createVegetationParts(
  kind: VegetationKind
): readonly VegetationPart[] {
  switch (kind) {
    case "tree":
      return [
        {
          geometry: new THREE.CylinderGeometry(0.18, 0.28, 1.6, 6),
          material: trunkMaterial,
          local: localTransform(0, 0.8, 0, 1),
          castsShadow: true,
        },
        {
          geometry: new THREE.ConeGeometry(1.1, 2.2, 6),
          material: vegetationMaterial,
          local: localTransform(0, 2.5, 0, 1),
          castsShadow: true,
        },
        {
          geometry: new THREE.ConeGeometry(0.8, 1.6, 6),
          material: vegetationMaterial,
          local: localTransform(0, 3.7, 0, 1),
          castsShadow: true,
        },
      ];
    case "bush":
      return [
        {
          geometry: new THREE.CylinderGeometry(0.1, 0.14, 0.3, 5),
          material: trunkMaterial,
          local: localTransform(0, 0.15, 0, 1),
          castsShadow: true,
        },
        {
          geometry: new THREE.IcosahedronGeometry(0.45, 0),
          material: vegetationMaterial,
          local: localTransform(0, 0.55, 0, 1),
          castsShadow: true,
        },
      ];
  }
}
