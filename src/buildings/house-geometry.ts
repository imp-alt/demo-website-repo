import * as THREE from "three";
import type { House } from "./house-types.js";
import {
  buildingMaterial,
  roofMaterial,
  windowMaterial,
} from "../render/materials.js";

/**
 * Creates a low-poly house mesh from a House entity.
 *
 * The house consists of:
 * - A box body (walls) using the warm cream building material.
 * - A pyramid roof (cone with 4 segments) using the terracotta roof material.
 * - Two inset window boxes on the front face using the bright blue window material.
 * - A door inset on the front face.
 *
 * Dimensions are derived from `house.dimensions`. The group is positioned
 * at `house.position` so it sits correctly in the world.
 *
 * @param house - The House entity to generate a mesh for.
 * @returns A THREE.Group containing the house geometry.
 */
export function createHouseMesh(house: House): THREE.Group {
  const group = new THREE.Group();
  group.name = `house-${house.id}`;

  const { width, depth, height } = house.dimensions;

  // Walls: a box centered at y = height/2 so bottom is at y = 0.
  const wallGeometry = new THREE.BoxGeometry(width, height, depth);
  const walls = new THREE.Mesh(wallGeometry, buildingMaterial);
  walls.position.set(0, height / 2, 0);
  walls.castShadow = true;
  walls.receiveShadow = true;
  group.add(walls);

  // Roof: a cone (pyramid) sitting on top of the walls.
  // Radius is slightly larger than the wall half-width for overhang.
  const roofRadius = Math.sqrt(width * width + depth * depth) / 2 + 0.3;
  const roofHeight = 2;
  const roofGeometry = new THREE.ConeGeometry(roofRadius, roofHeight, 4);
  const roof = new THREE.Mesh(roofGeometry, roofMaterial);
  roof.position.set(0, height + roofHeight / 2, 0);
  roof.rotation.y = Math.PI / 4; // Rotate 45° so pyramid edges align with walls.
  roof.castShadow = true;
  roof.receiveShadow = true;
  group.add(roof);

  // Windows: two small inset boxes on the front face (+Z side).
  const windowGeometry = new THREE.BoxGeometry(0.8, 0.8, 0.1);

  const windowLeft = new THREE.Mesh(windowGeometry, windowMaterial);
  windowLeft.position.set(-width / 4, height / 2, depth / 2 + 0.05);
  windowLeft.castShadow = false;
  windowLeft.receiveShadow = false;
  group.add(windowLeft);

  const windowRight = new THREE.Mesh(windowGeometry, windowMaterial);
  windowRight.position.set(width / 4, height / 2, depth / 2 + 0.05);
  windowRight.castShadow = false;
  windowRight.receiveShadow = false;
  group.add(windowRight);

  // Door: a dark inset box on the front face, centered horizontally.
  const doorGeometry = new THREE.BoxGeometry(1.0, 1.8, 0.1);
  const doorMaterial = new THREE.MeshStandardMaterial({
    color: 0x6b4c3b, // Warm brown from palette (VEGETATION_TRUNK).
    roughness: 0.8,
    metalness: 0.0,
  });
  const door = new THREE.Mesh(doorGeometry, doorMaterial);
  door.position.set(0, 0.9, depth / 2 + 0.05);
  door.castShadow = false;
  door.receiveShadow = false;
  group.add(door);

  // Position the entire group at the house's world position.
  group.position.set(house.position.x, house.position.y, house.position.z);

  return group;
}
