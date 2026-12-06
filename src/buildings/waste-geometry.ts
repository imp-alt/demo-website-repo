import * as THREE from "three";
import type { WasteFacility } from "./waste-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  signMaterial,
  windowMaterial,
} from "../render/materials.js";

/** Thickness of the flat roof slab sitting on top of the body. */
export const ROOF_SLAB_THICKNESS = 0.3;

/** Height of the processing-hall mass on the north half of the roof. */
export const HALL_HEIGHT = 1.6;

/** Height of one vent/chimney stack above the processing hall. */
export const STACK_HEIGHT = 2.0;

/** Width of a storage bunker sitting on the roof. */
export const BUNKER_WIDTH = 2.4;

/** Height of a storage bunker sitting on the roof. */
export const BUNKER_HEIGHT = 0.9;

/** Depth of a storage bunker sitting on the roof. */
export const BUNKER_DEPTH = 1.8;

/** Width of the collection-bay platform along the south face. */
export const BAY_PLATFORM_WIDTH = 0.45; // Fraction of the body width.

/** Height of the collection-bay platform. */
export const BAY_PLATFORM_HEIGHT = 0.5;

/**
 * Creates a low-poly waste collection facility mesh from a
 * WasteFacility entity.
 *
 * The facility has an industrial-civic silhouette:
 * - A box body (walls) using the warm cream building material.
 * - A flat roof slab with a slight overhang (terracotta).
 * - A processing-hall mass on the north half of the roof (dark warm
 *   brown) with vent/chimney stacks rising from it.
 * - Storage bunkers (low wide boxes) flanking the hall on the roof.
 * - An enclosed collection/tipping bay on the south (entry) face: a low
 *   concrete-look platform and a wide roll-up door.
 * - A signage band above the bay and small window panes (bright blue
 *   glass) on the south and side faces.
 *
 * Dimensions are derived from `wasteFacility.dimensions`. The group is
 * positioned at `wasteFacility.position` so it sits correctly in the
 * world.
 *
 * Every roof attachment, stack, bunker, and facade piece is a child of
 * the body mesh so procedural variation can rescale the body without
 * breaking their alignment.
 *
 * @param wasteFacility - The WasteFacility entity to generate a mesh for.
 * @returns A THREE.Group containing the facility geometry.
 */
export function createWasteFacilityMesh(
  wasteFacility: WasteFacility
): THREE.Group {
  const group = new THREE.Group();
  group.name = `waste-${wasteFacility.id}`;

  const { width, depth, height } = wasteFacility.dimensions;
  const wallTopY = height / 2; // Body-local Y of the wall top.

  // Body: a box centered at y = height/2 so the bottom is at y = 0.
  const bodyGeometry = new THREE.BoxGeometry(width, height, depth);
  const body = new THREE.Mesh(bodyGeometry, buildingMaterial);
  body.name = "waste-body";
  body.position.set(0, wallTopY, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Roof: flat slab with a small overhang, sitting on top of the walls.
  body.add(createWasteRoof(width, depth, wallTopY));

  // Processing hall: a low mass on the north (-Z) half of the roof,
  // reading as the processing plant rather than a plain box.
  const hallGeometry = new THREE.BoxGeometry(
    width * 0.4,
    HALL_HEIGHT,
    depth * 0.45
  );
  const hall = new THREE.Mesh(hallGeometry, trunkMaterial);
  hall.name = "waste-hall";
  hall.position.set(
    0,
    wallTopY + ROOF_SLAB_THICKNESS + HALL_HEIGHT / 2,
    -depth * 0.2
  );
  hall.castShadow = true;
  hall.receiveShadow = true;
  body.add(hall);

  // Vent/chimney stacks rising from the processing-hall roof.
  body.add(
    createWasteStack(-width * 0.12, -depth * 0.2, wallTopY, "waste-stack-0")
  );
  body.add(
    createWasteStack(width * 0.12, -depth * 0.2, wallTopY, "waste-stack-1")
  );

  // Storage bunkers: low wide boxes flanking the hall on the roof.
  body.add(
    createWasteBunker(-width * 0.32, -depth * 0.28, wallTopY, "waste-bunker-0")
  );
  body.add(
    createWasteBunker(width * 0.32, -depth * 0.28, wallTopY, "waste-bunker-1")
  );

  // Collection bay: platform and roll-up door centered on the south face.
  body.add(createCollectionBay(width, depth, "waste-bay"));

  // Signage band above the bay on the south face.
  const signGeometry = new THREE.BoxGeometry(width * 0.5, 0.6, 0.15);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "waste-sign";
  sign.position.set(0, height - 0.8 - wallTopY, depth / 2 + 0.075);
  body.add(sign);

  // Windows: small panes flanking the signage band on the south face,
  // plus two panes per side face.
  const windows = new THREE.Group();
  windows.name = "waste-windows";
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

  // Position the entire group at the facility's world position.
  group.position.set(
    wasteFacility.position.x,
    wasteFacility.position.y,
    wasteFacility.position.z
  );

  return group;
}

/**
 * Creates the flat roof slab for a waste facility body.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param wallTopY - Body-local Y of the wall top.
 * @returns A mesh named "waste-roof".
 */
export function createWasteRoof(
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
  roof.name = "waste-roof";
  roof.position.set(0, wallTopY + ROOF_SLAB_THICKNESS / 2, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  return roof;
}

/**
 * Creates one vent/chimney stack for a waste facility.
 *
 * The stack is a low-poly tapered cylinder in the trunk brown, rising
 * from the base Y supplied by the caller (the processing-hall roof).
 *
 * @param x - Body-local X offset from the body center.
 * @param z - Body-local Z offset from the body center.
 * @param wallTopY - Body-local Y of the wall top; the stack base sits on
 *   the processing-hall roof above it.
 * @param name - Object name used to find the stack during variation.
 * @returns A mesh named `name`.
 */
export function createWasteStack(
  x: number,
  z: number,
  wallTopY: number,
  name: string
): THREE.Mesh {
  const baseY = wallTopY + ROOF_SLAB_THICKNESS + HALL_HEIGHT;
  const stackGeometry = new THREE.CylinderGeometry(0.3, 0.4, STACK_HEIGHT, 6);
  const stack = new THREE.Mesh(stackGeometry, trunkMaterial);
  stack.name = name;
  stack.position.set(x, baseY + STACK_HEIGHT / 2, z);
  stack.castShadow = true;
  stack.receiveShadow = true;
  return stack;
}

/**
 * Creates one storage bunker for a waste facility roof.
 *
 * The bunker is a low wide box in the trunk brown sitting on the roof
 * slab, reading as covered storage beside the processing hall.
 *
 * @param x - Body-local X offset from the body center.
 * @param z - Body-local Z offset from the body center.
 * @param wallTopY - Body-local Y of the wall top.
 * @param name - Object name used to find the bunker during variation.
 * @returns A mesh named `name`.
 */
export function createWasteBunker(
  x: number,
  z: number,
  wallTopY: number,
  name: string
): THREE.Mesh {
  const bunkerGeometry = new THREE.BoxGeometry(
    BUNKER_WIDTH,
    BUNKER_HEIGHT,
    BUNKER_DEPTH
  );
  const bunker = new THREE.Mesh(bunkerGeometry, trunkMaterial);
  bunker.name = name;
  bunker.position.set(x, wallTopY + ROOF_SLAB_THICKNESS + BUNKER_HEIGHT / 2, z);
  bunker.castShadow = true;
  bunker.receiveShadow = true;
  return bunker;
}

/**
 * Creates the enclosed collection/tipping bay for a waste facility.
 *
 * The bay is a low concrete-look platform (trunk brown) on the ground
 * against the south face, with a wide roll-up door recessed into the
 * wall above it. The entry point sits one unit clear of the wall.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent), used to place the bay on the face.
 * @param name - Object name used to find the bay during variation.
 * @returns A group named `name`.
 */
export function createCollectionBay(
  width: number,
  depth: number,
  name: string
): THREE.Group {
  const bay = new THREE.Group();
  bay.name = name;

  const bayWidth = width * BAY_PLATFORM_WIDTH;

  // Platform: a low slab on the ground, protruding from the south face.
  const platformGeometry = new THREE.BoxGeometry(
    bayWidth,
    BAY_PLATFORM_HEIGHT,
    1.6
  );
  const platform = new THREE.Mesh(platformGeometry, trunkMaterial);
  platform.name = `${name}-platform`;
  platform.position.set(0, BAY_PLATFORM_HEIGHT / 2, depth / 2 + 0.8);
  platform.castShadow = true;
  platform.receiveShadow = true;
  bay.add(platform);

  // Roll-up door: a wide inset panel above the platform.
  const doorGeometry = new THREE.BoxGeometry(bayWidth - 0.6, 2.2, 0.12);
  const door = new THREE.Mesh(doorGeometry, trunkMaterial);
  door.name = `${name}-door`;
  door.position.set(0, BAY_PLATFORM_HEIGHT + 1.1, depth / 2 + 0.06);
  bay.add(door);

  return bay;
}
