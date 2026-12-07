import * as THREE from "three";
import type { House } from "./house-types.js";
import {
  buildingMaterial,
  roofMaterial,
  windowMaterial,
} from "../render/materials.js";

/** Height of the house's pyramid roof above the wall top. */
export const HOUSE_ROOF_HEIGHT = 2;

/**
 * Creates a low-poly house mesh from a House entity.
 *
 * The house consists of:
 * - A box body (walls) using the warm cream building material.
 * - A pyramid roof (cone with 4 segments) using the terracotta roof material.
 * - Two inset window boxes on the front face using the bright blue window material.
 * - A door inset on the front face.
 *
 * The roof, windows, and door are named children of the walls mesh in
 * walls-local coordinates (the convention every other building module
 * uses), so procedural variation can rescale the walls without breaking
 * their alignment: walls-local y = 0 is the wall mid-height, the wall
 * top is at +height/2, and the front face is at +depth/2.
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
  walls.name = "house-walls";
  walls.position.set(0, height / 2, 0);
  walls.castShadow = true;
  walls.receiveShadow = true;
  group.add(walls);

  // Roof: a cone (pyramid) sitting on top of the walls, in walls-local
  // coordinates. Radius is slightly larger than the wall half-width for
  // overhang.
  const roofRadius = Math.sqrt(width * width + depth * depth) / 2 + 0.3;
  const roofGeometry = new THREE.ConeGeometry(roofRadius, HOUSE_ROOF_HEIGHT, 4);
  const roof = new THREE.Mesh(roofGeometry, roofMaterial);
  roof.name = "house-roof";
  roof.position.set(0, height / 2 + HOUSE_ROOF_HEIGHT / 2, 0);
  roof.rotation.y = Math.PI / 4; // Rotate 45° so pyramid edges align with walls.
  roof.castShadow = true;
  roof.receiveShadow = true;
  walls.add(roof);

  // Windows: two small inset boxes on the front face (+Z side), in
  // walls-local coordinates.
  const windowGeometry = new THREE.BoxGeometry(0.8, 0.8, 0.1);

  const windowLeft = new THREE.Mesh(windowGeometry, windowMaterial);
  windowLeft.name = "house-window-0";
  windowLeft.position.set(-width / 4, 0, depth / 2 + 0.05);
  windowLeft.castShadow = false;
  windowLeft.receiveShadow = false;
  walls.add(windowLeft);

  const windowRight = new THREE.Mesh(windowGeometry, windowMaterial);
  windowRight.name = "house-window-1";
  windowRight.position.set(width / 4, 0, depth / 2 + 0.05);
  windowRight.castShadow = false;
  windowRight.receiveShadow = false;
  walls.add(windowRight);

  // Door: a dark inset box on the front face, centered horizontally, in
  // walls-local coordinates.
  const doorGeometry = new THREE.BoxGeometry(1.0, 1.8, 0.1);
  const doorMaterial = new THREE.MeshStandardMaterial({
    color: 0x6b4c3b, // Warm brown from palette (VEGETATION_TRUNK).
    roughness: 0.8,
    metalness: 0.0,
  });
  const door = new THREE.Mesh(doorGeometry, doorMaterial);
  door.name = "house-door";
  door.position.set(0, 0.9 - height / 2, depth / 2 + 0.05);
  door.castShadow = false;
  door.receiveShadow = false;
  walls.add(door);

  // Position the entire group at the house's world position.
  group.position.set(house.position.x, house.position.y, house.position.z);

  return group;
}
