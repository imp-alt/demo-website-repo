import * as THREE from "three";
import type { Restaurant } from "./restaurant-types.js";
import {
  buildingMaterial,
  roofMaterial,
  windowMaterial,
  signMaterial,
  trunkMaterial,
} from "../render/materials.js";

/**
 * Creates a low-poly restaurant mesh from a Restaurant entity.
 *
 * The restaurant consists of:
 * - A box body (walls) using the warm cream building material.
 * - A flat roof slab with a slight overhang (terracotta).
 * - An awning tilted down over the entry on the south face.
 * - Two storefront window insets and a wood door on the south face.
 * - A signage panel above the awning (warm yellow accent).
 *
 * Dimensions are derived from `restaurant.dimensions`. The group is
 * positioned at `restaurant.position` so it sits correctly in the world.
 *
 * Every facade attachment is a child of the walls mesh so procedural
 * variation can rescale the body without breaking their alignment.
 *
 * @param restaurant - The Restaurant entity to generate a mesh for.
 * @returns A THREE.Group containing the restaurant geometry.
 */
export function createRestaurantMesh(restaurant: Restaurant): THREE.Group {
  const group = new THREE.Group();
  group.name = `restaurant-${restaurant.id}`;

  const { width, depth, height } = restaurant.dimensions;

  // Walls: a box centered at y = height/2 so the bottom is at y = 0.
  const wallGeometry = new THREE.BoxGeometry(width, height, depth);
  const walls = new THREE.Mesh(wallGeometry, buildingMaterial);
  walls.name = "restaurant-walls";
  walls.position.set(0, height / 2, 0);
  walls.castShadow = true;
  walls.receiveShadow = true;
  group.add(walls);

  // Roof: a flat slab with a small overhang, sitting on top of the walls.
  // Positions below are walls-local: the walls origin is at their center.
  const roofGeometry = new THREE.BoxGeometry(width + 0.4, 0.3, depth + 0.4);
  const roof = new THREE.Mesh(roofGeometry, roofMaterial);
  roof.name = "restaurant-roof";
  roof.position.set(0, height / 2 + 0.15, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  walls.add(roof);

  // Awning: a thin slab tilted down (rotation.x > 0 lowers the +Z edge)
  // over the entry on the south face. It uses the shared roof material;
  // varyRestaurant clones it before recoloring so one restaurant's color
  // never leaks to another building.
  const awningGeometry = new THREE.BoxGeometry(width * 0.6, 0.12, 1.6);
  const awning = new THREE.Mesh(awningGeometry, roofMaterial);
  awning.name = "restaurant-awning";
  awning.position.set(0, 2.5 - height / 2, depth / 2 + 0.6);
  awning.rotation.x = 0.3;
  awning.castShadow = true;
  walls.add(awning);

  // Storefront windows: two wide insets flanking the door on the south face.
  const windowGeometry = new THREE.BoxGeometry(1.8, 1.4, 0.1);

  const windowLeft = new THREE.Mesh(windowGeometry, windowMaterial);
  windowLeft.name = "restaurant-window-left";
  windowLeft.position.set(-width / 4 - 0.8, 1.6 - height / 2, depth / 2 + 0.05);
  walls.add(windowLeft);

  const windowRight = new THREE.Mesh(windowGeometry, windowMaterial);
  windowRight.name = "restaurant-window-right";
  windowRight.position.set(width / 4 + 0.8, 1.6 - height / 2, depth / 2 + 0.05);
  walls.add(windowRight);

  // Door: a wood inset on the south face, centered horizontally.
  const doorGeometry = new THREE.BoxGeometry(1.2, 2.2, 0.12);
  const door = new THREE.Mesh(doorGeometry, trunkMaterial);
  door.name = "restaurant-door";
  door.position.set(0, 1.1 - height / 2, depth / 2 + 0.06);
  walls.add(door);

  // Sign: a horizontal panel above the awning, below the roof slab.
  const signGeometry = new THREE.BoxGeometry(4.5, 0.6, 0.15);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "restaurant-sign";
  sign.position.set(0, 3.1 - height / 2, depth / 2 + 0.075);
  walls.add(sign);

  // Position the entire group at the restaurant's world position.
  group.position.set(
    restaurant.position.x,
    restaurant.position.y,
    restaurant.position.z
  );

  return group;
}
