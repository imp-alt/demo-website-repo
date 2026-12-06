import * as THREE from "three";
import { buildingMaterial, roofMaterial, windowMaterial } from "./materials.js";

/**
 * Creates a simple low-poly house as a reference asset.
 *
 * This asset demonstrates the full pipeline: palette → material → geometry →
 * scene placement. It uses shared materials from materials.ts and follows the
 * geometry conventions (distinct roof shape, window insets, multiple palette
 * colours). All future building/asset cards should follow this pattern.
 *
 * The house consists of:
 * - A box for the walls (warm cream).
 * - A cone/pyramid for the roof (terracotta).
 * - Small inset boxes for windows (bright blue).
 *
 * @returns A THREE.Group containing the house geometry.
 */
export function createReferenceAsset(): THREE.Group {
  const group = new THREE.Group();

  // Walls: a box 4 units wide, 3 units tall, 4 units deep.
  const wallGeometry = new THREE.BoxGeometry(4, 3, 4);
  const walls = new THREE.Mesh(wallGeometry, buildingMaterial);
  walls.position.set(0, 1.5, 0); // Center at y=1.5 so bottom is at y=0.
  group.add(walls);

  // Roof: a cone (pyramid-like) 4.5 units radius, 2 units tall.
  // Using ConeGeometry with 4 segments creates a pyramid shape.
  const roofGeometry = new THREE.ConeGeometry(3.2, 2, 4);
  const roof = new THREE.Mesh(roofGeometry, roofMaterial);
  roof.position.set(0, 4, 0); // Sits on top of walls (walls top at y=3).
  roof.rotation.y = Math.PI / 4; // Rotate 45° so pyramid edges align with walls.
  group.add(roof);

  // Windows: two small inset boxes on the front face (+Z side).
  const windowGeometry = new THREE.BoxGeometry(0.8, 0.8, 0.1);

  const windowLeft = new THREE.Mesh(windowGeometry, windowMaterial);
  windowLeft.position.set(-1, 2, 2.05); // Front face, slightly inset.
  group.add(windowLeft);

  const windowRight = new THREE.Mesh(windowGeometry, windowMaterial);
  windowRight.position.set(1, 2, 2.05);
  group.add(windowRight);

  return group;
}
