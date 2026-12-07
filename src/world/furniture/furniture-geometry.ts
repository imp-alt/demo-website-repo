import * as THREE from "three";
import { ACCENT_LIGHT, BUILDING_WALL } from "../../render/palette.js";
import {
  buildingMaterial,
  roofMaterial,
  signMaterial,
  trunkMaterial,
} from "../../render/materials.js";
import type { FurnitureKind } from "./furniture-types.js";

/** One part of a furniture template: geometry, material, and local transform. */
export interface FurniturePart {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
  readonly local: THREE.Matrix4;
  readonly castsShadow: boolean;
}

/** Lamp-head material: warm light glow from the palette, emissive.
 * Exported so the day/night system can drive its emissiveIntensity; the
 * values here are the fully-lit baseline. */
export const lampMaterial = new THREE.MeshStandardMaterial({
  color: ACCENT_LIGHT,
  emissive: ACCENT_LIGHT,
  emissiveIntensity: 0.5,
  roughness: 0.4,
  metalness: 0.0,
});

/** Base material for painted fence rails (warm cream, palette token). */
const railMaterial = new THREE.MeshStandardMaterial({
  color: BUILDING_WALL,
  roughness: 0.85,
  metalness: 0.0,
});

/** Composes a local transform matrix from position and Y-rotation. */
function localTransform(
  x: number,
  y: number,
  z: number,
  rotationY = 0
): THREE.Matrix4 {
  const matrix = new THREE.Matrix4();
  matrix.compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      rotationY
    ),
    new THREE.Vector3(1, 1, 1)
  );
  return matrix;
}

/**
 * Returns the part definitions for one furniture kind in local space:
 * the origin sits at ground level and local +Z faces the road (the direction
 * the placement rotation aligns with). Every kind combines at least two
 * palette colours so no item reads as a gray cube.
 *
 * Geometries are created fresh per call; callers share them across instances.
 */
export function createFurnitureParts(
  kind: FurnitureKind
): readonly FurniturePart[] {
  switch (kind) {
    case "streetlight":
      return [
        {
          geometry: new THREE.CylinderGeometry(0.3, 0.36, 0.2, 8),
          material: trunkMaterial,
          local: localTransform(0, 0.1, 0),
          castsShadow: true,
        },
        {
          geometry: new THREE.CylinderGeometry(0.07, 0.09, 4, 6),
          material: trunkMaterial,
          local: localTransform(0, 2.1, 0),
          castsShadow: true,
        },
        {
          geometry: new THREE.BoxGeometry(0.08, 0.08, 0.6),
          material: trunkMaterial,
          local: localTransform(0, 4.0, 0.3),
          castsShadow: true,
        },
        {
          geometry: new THREE.BoxGeometry(0.35, 0.25, 0.35),
          material: lampMaterial,
          local: localTransform(0, 3.9, 0.55),
          castsShadow: false,
        },
      ];
    case "bench":
      return [
        {
          geometry: new THREE.BoxGeometry(1.4, 0.08, 0.45),
          material: trunkMaterial,
          local: localTransform(0, 0.45, 0),
          castsShadow: true,
        },
        {
          geometry: new THREE.BoxGeometry(1.4, 0.4, 0.08),
          material: trunkMaterial,
          local: localTransform(0, 0.72, -0.2),
          castsShadow: true,
        },
        {
          geometry: new THREE.BoxGeometry(0.08, 0.45, 0.4),
          material: roofMaterial,
          local: localTransform(-0.6, 0.225, 0),
          castsShadow: true,
        },
        {
          geometry: new THREE.BoxGeometry(0.08, 0.45, 0.4),
          material: roofMaterial,
          local: localTransform(0.6, 0.225, 0),
          castsShadow: true,
        },
      ];
    case "sign":
      return [
        {
          geometry: new THREE.CylinderGeometry(0.06, 0.06, 1.8, 6),
          material: trunkMaterial,
          local: localTransform(0, 0.9, 0),
          castsShadow: true,
        },
        {
          geometry: new THREE.BoxGeometry(0.9, 0.5, 0.08),
          material: signMaterial,
          local: localTransform(0, 1.7, 0),
          castsShadow: true,
        },
      ];
    case "bin":
      return [
        {
          geometry: new THREE.CylinderGeometry(0.3, 0.25, 0.7, 8),
          material: trunkMaterial,
          local: localTransform(0, 0.35, 0),
          castsShadow: true,
        },
        {
          geometry: new THREE.CylinderGeometry(0.33, 0.33, 0.08, 8),
          material: buildingMaterial,
          local: localTransform(0, 0.74, 0),
          castsShadow: true,
        },
      ];
    case "fence":
      return [
        {
          geometry: new THREE.BoxGeometry(0.1, 0.9, 0.1),
          material: trunkMaterial,
          local: localTransform(0, 0.45, -0.75),
          castsShadow: true,
        },
        {
          geometry: new THREE.BoxGeometry(0.1, 0.9, 0.1),
          material: trunkMaterial,
          local: localTransform(0, 0.45, 0.75),
          castsShadow: true,
        },
        {
          geometry: new THREE.BoxGeometry(0.06, 0.08, 1.6),
          material: railMaterial,
          local: localTransform(0, 0.3, 0),
          castsShadow: true,
        },
        {
          geometry: new THREE.BoxGeometry(0.06, 0.08, 1.6),
          material: railMaterial,
          local: localTransform(0, 0.7, 0),
          castsShadow: true,
        },
      ];
  }
}
