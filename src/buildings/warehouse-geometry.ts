import * as THREE from "three";
import type { Warehouse } from "./warehouse-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  signMaterial,
  windowMaterial,
} from "../render/materials.js";

/** Thickness of the flat roof slab sitting on top of the body. */
export const ROOF_SLAB_THICKNESS = 0.3;

/** Height of a storage silo (world units), above the roof line. */
export const SILO_HEIGHT = 3.2;

/** Radius of a storage silo at its base. */
export const SILO_BASE_RADIUS = 0.9;

/** Width of the loading dock platform along the south face. */
export const DOCK_PLATFORM_WIDTH = 3;

/** Height of the loading dock platform. */
export const DOCK_PLATFORM_HEIGHT = 0.5;

/**
 * Creates a low-poly warehouse mesh from a Warehouse entity.
 *
 * The warehouse consists of:
 * - A box body (walls) using the warm cream building material.
 * - A flat roof slab with a slight overhang (terracotta).
 * - A loading dock on the south (entry) face: a low concrete platform
 *   and a wide roll-up door (dark warm brown).
 * - Storage silos (6-sided tapered cylinders) toward the north side.
 * - A signage band above the dock and clerestory window panes flanking
 *   it (bright blue glass), plus window panes on the side faces.
 *
 * Dimensions are derived from `warehouse.dimensions`. The group is
 * positioned at `warehouse.position` so it sits correctly in the world.
 *
 * Every roof, dock, silo, and facade attachment is a child of the body
 * mesh so procedural variation can rescale the body without breaking
 * their alignment.
 *
 * @param warehouse - The Warehouse entity to generate a mesh for.
 * @returns A THREE.Group containing the warehouse geometry.
 */
export function createWarehouseMesh(warehouse: Warehouse): THREE.Group {
  const group = new THREE.Group();
  group.name = `warehouse-${warehouse.id}`;

  const { width, depth, height } = warehouse.dimensions;
  const wallTopY = height / 2; // Body-local Y of the wall top.

  // Body: a box centered at y = height/2 so the bottom is at y = 0.
  const bodyGeometry = new THREE.BoxGeometry(width, height, depth);
  const body = new THREE.Mesh(bodyGeometry, buildingMaterial);
  body.name = "warehouse-body";
  body.position.set(0, wallTopY, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Roof: flat slab with a small overhang, sitting on top of the walls.
  body.add(createFlatRoof(width, depth, wallTopY));

  // Loading dock: platform and roll-up door centered on the south face.
  body.add(createLoadingDock(0, width, depth, "warehouse-dock-0"));

  // Silos: a pair of storage silos toward the north (-Z) side of the
  // roof, reading as bulk storage rather than a plain box.
  body.add(createSilo(-1.6, -depth / 4, wallTopY, "warehouse-silo-0"));
  body.add(createSilo(1.6, -depth / 4, wallTopY, "warehouse-silo-1"));

  // Signage band above the dock on the south face.
  const signGeometry = new THREE.BoxGeometry(width * 0.5, 0.6, 0.15);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "warehouse-sign";
  sign.position.set(0, height - 0.8 - wallTopY, depth / 2 + 0.075);
  body.add(sign);

  // Clerestory windows: panes flanking the signage band on the south
  // face, plus two panes per side face.
  const windows = new THREE.Group();
  windows.name = "warehouse-windows";
  const southPaneGeometry = new THREE.BoxGeometry(1.5, 0.9, 0.1);
  const sidePaneGeometry = new THREE.BoxGeometry(0.1, 0.9, 1.5);
  const paneY = height - 0.8 - wallTopY;

  const paneSpecs: Array<[THREE.BoxGeometry, number, number, number]> = [
    [southPaneGeometry, -width / 4, paneY, depth / 2 + 0.05],
    [southPaneGeometry, width / 4, paneY, depth / 2 + 0.05],
    [sidePaneGeometry, width / 2 + 0.05, paneY, -depth / 6],
    [sidePaneGeometry, width / 2 + 0.05, paneY, depth / 6],
    [sidePaneGeometry, -(width / 2 + 0.05), paneY, -depth / 6],
    [sidePaneGeometry, -(width / 2 + 0.05), paneY, depth / 6],
  ];
  for (const [geometry, x, y, z] of paneSpecs) {
    const pane = new THREE.Mesh(geometry, windowMaterial);
    pane.position.set(x, y, z);
    pane.castShadow = false;
    pane.receiveShadow = false;
    windows.add(pane);
  }
  body.add(windows);

  // Position the entire group at the warehouse's world position.
  group.position.set(
    warehouse.position.x,
    warehouse.position.y,
    warehouse.position.z
  );

  return group;
}

/**
 * Creates the flat roof slab for a warehouse body.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param wallTopY - Body-local Y of the wall top.
 * @returns A mesh named "warehouse-roof".
 */
export function createFlatRoof(
  width: number,
  depth: number,
  wallTopY: number
): THREE.Mesh {
  const roofGeometry = new THREE.BoxGeometry(
    width + 0.4,
    ROOF_SLAB_THICKNESS,
    depth + 0.4
  );
  const roof = new THREE.Mesh(roofGeometry, roofMaterial);
  roof.name = "warehouse-roof";
  roof.position.set(0, wallTopY + ROOF_SLAB_THICKNESS / 2, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  return roof;
}

/**
 * Creates one loading dock for a warehouse body.
 *
 * The dock is a low concrete-look platform (trunk brown) sitting on the
 * ground against the south face, with a wide roll-up door recessed into
 * the wall above it.
 *
 * @param x - Body-local X offset of the dock center.
 * @param width - Body width (X extent), used to keep the dock on the wall.
 * @param depth - Body depth (Z extent), used to place the dock on the face.
 * @param name - Object name used to find the dock during variation.
 * @returns A group named `name`.
 */
export function createLoadingDock(
  x: number,
  width: number,
  depth: number,
  name: string
): THREE.Group {
  const dock = new THREE.Group();
  dock.name = name;

  // Platform: a low slab on the ground, protruding from the south face.
  const platformGeometry = new THREE.BoxGeometry(
    DOCK_PLATFORM_WIDTH,
    DOCK_PLATFORM_HEIGHT,
    1.6
  );
  const platform = new THREE.Mesh(platformGeometry, trunkMaterial);
  platform.name = `${name}-platform`;
  platform.position.set(x, DOCK_PLATFORM_HEIGHT / 2, depth / 2 + 0.8);
  platform.castShadow = true;
  platform.receiveShadow = true;
  dock.add(platform);

  // Roll-up door: a wide inset panel above the platform.
  const doorGeometry = new THREE.BoxGeometry(
    DOCK_PLATFORM_WIDTH - 0.6,
    2.4,
    0.12
  );
  const door = new THREE.Mesh(doorGeometry, trunkMaterial);
  door.name = `${name}-door`;
  door.position.set(x, DOCK_PLATFORM_HEIGHT + 1.2, depth / 2 + 0.06);
  dock.add(door);

  // Keep the dock inside the wall span when variation rescales the body.
  const limit = Math.max(0, width / 2 - DOCK_PLATFORM_WIDTH / 2 - 0.4);
  dock.position.x = Math.max(-limit, Math.min(limit, x));

  return dock;
}

/**
 * Creates one storage silo for a warehouse roof.
 *
 * The silo is a low-poly 6-sided tapered cylinder (wide base, narrower
 * top) in the trunk brown, rising from the wall top so it reads as
 * penetrating the roof.
 *
 * @param x - Body-local X offset from the body center.
 * @param z - Body-local Z offset from the body center.
 * @param wallTopY - Body-local Y of the wall top.
 * @param name - Object name used to find the silo during variation.
 * @returns A mesh named `name`.
 */
export function createSilo(
  x: number,
  z: number,
  wallTopY: number,
  name: string
): THREE.Mesh {
  const siloGeometry = new THREE.CylinderGeometry(
    SILO_BASE_RADIUS * 0.7,
    SILO_BASE_RADIUS,
    SILO_HEIGHT,
    6
  );
  const silo = new THREE.Mesh(siloGeometry, trunkMaterial);
  silo.name = name;
  silo.position.set(x, wallTopY + SILO_HEIGHT / 2, z);
  silo.castShadow = true;
  silo.receiveShadow = true;
  return silo;
}
