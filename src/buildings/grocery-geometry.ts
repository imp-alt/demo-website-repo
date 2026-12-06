import * as THREE from "three";
import type { Grocery } from "./grocery-types.js";
import {
  buildingMaterial,
  roofMaterial,
  windowMaterial,
  signMaterial,
  trunkMaterial,
} from "../render/materials.js";

/**
 * Creates a low-poly grocery store mesh from a Grocery entity.
 *
 * The grocery store consists of:
 * - A box body (walls) using the warm cream building material.
 * - A flat roof slab with a slight overhang (terracotta).
 * - A storefront awning tilted down over the entry on the south face.
 * - Two wide display window insets and a wood door on the south face.
 * - A signage panel above the awning (warm yellow accent).
 *
 * Dimensions are derived from `grocery.dimensions`. The group is
 * positioned at `grocery.position` so it sits correctly in the world.
 *
 * Every facade attachment is a child of the walls mesh so procedural
 * variation can rescale the body without breaking their alignment.
 *
 * @param grocery - The Grocery entity to generate a mesh for.
 * @returns A THREE.Group containing the grocery store geometry.
 */
export function createGroceryMesh(grocery: Grocery): THREE.Group {
  const group = new THREE.Group();
  group.name = `grocery-${grocery.id}`;

  const { width, depth, height } = grocery.dimensions;

  // Walls: a box centered at y = height/2 so the bottom is at y = 0.
  const wallGeometry = new THREE.BoxGeometry(width, height, depth);
  const walls = new THREE.Mesh(wallGeometry, buildingMaterial);
  walls.name = "grocery-walls";
  walls.position.set(0, height / 2, 0);
  walls.castShadow = true;
  walls.receiveShadow = true;
  group.add(walls);

  // Roof: a flat slab with a small overhang, sitting on top of the walls.
  // Positions below are walls-local: the walls origin is at their center.
  const roofGeometry = new THREE.BoxGeometry(width + 0.4, 0.3, depth + 0.4);
  const roof = new THREE.Mesh(roofGeometry, roofMaterial);
  roof.name = "grocery-roof";
  roof.position.set(0, height / 2 + 0.15, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  walls.add(roof);

  // Awning: a thin slab tilted down (rotation.x > 0 lowers the +Z edge)
  // over the entry on the south face. It uses the shared roof material;
  // varyGrocery clones it before recoloring so one grocery store's color
  // never leaks to another building.
  const awningGeometry = new THREE.BoxGeometry(width * 0.7, 0.12, 1.8);
  const awning = new THREE.Mesh(awningGeometry, roofMaterial);
  awning.name = "grocery-awning";
  awning.position.set(0, 2.6 - height / 2, depth / 2 + 0.7);
  awning.rotation.x = 0.3;
  awning.castShadow = true;
  walls.add(awning);

  // Storefront display windows: two wide insets flanking the door on the
  // south face, sized relative to the body so variation keeps them in
  // proportion.
  const windowGeometry = new THREE.BoxGeometry(width * 0.25, 1.6, 0.1);

  const windowLeft = new THREE.Mesh(windowGeometry, windowMaterial);
  windowLeft.name = "grocery-window-left";
  windowLeft.position.set(-width / 4 - 0.9, 1.7 - height / 2, depth / 2 + 0.05);
  walls.add(windowLeft);

  const windowRight = new THREE.Mesh(windowGeometry, windowMaterial);
  windowRight.name = "grocery-window-right";
  windowRight.position.set(width / 4 + 0.9, 1.7 - height / 2, depth / 2 + 0.05);
  walls.add(windowRight);

  // Door: a wood inset on the south face, centered horizontally.
  const doorGeometry = new THREE.BoxGeometry(1.4, 2.3, 0.12);
  const door = new THREE.Mesh(doorGeometry, trunkMaterial);
  door.name = "grocery-door";
  door.position.set(0, 1.15 - height / 2, depth / 2 + 0.06);
  walls.add(door);

  // Sign: a horizontal panel above the awning, below the roof slab.
  const signGeometry = new THREE.BoxGeometry(5.5, 0.8, 0.15);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "grocery-sign";
  sign.position.set(0, 3.5 - height / 2, depth / 2 + 0.075);
  walls.add(sign);

  // Position the entire group at the grocery store's world position.
  group.position.set(
    grocery.position.x,
    grocery.position.y,
    grocery.position.z
  );

  return group;
}
