import * as THREE from "three";
import type { Medical } from "./medical-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  windowMaterial,
} from "../render/materials.js";
import {
  ACCENT_MEDICAL,
  ACCENT_ROUGHNESS,
  ACCENT_METALNESS,
} from "../render/palette.js";

/** Thickness of the flat roof slab sitting on top of the body. */
export const ROOF_SLAB_THICKNESS = 0.3;

/** Arm length and bar thickness of the medical cross emblem. */
export const EMBLEM_ARM_LENGTH = 1.6;
export const EMBLEM_BAR_THICKNESS = 0.45;

/** Entrance door dimensions on the south face. */
const DOOR_WIDTH = 2.2;
const DOOR_HEIGHT = 2.6;

/** Entrance canopy slab dimensions on the south face. */
const CANOPY_WIDTH = 4.6;
const CANOPY_DEPTH = 1.7;
const CANOPY_THICKNESS = 0.16;

/** Window pane dimensions (width, height, inset thickness). */
const WINDOW_WIDTH = 1.0;
const WINDOW_HEIGHT = 1.3;
const WINDOW_INSET = 0.1;

/** Window row height above the ground plane; panes are children of the
 * body, so the body-local value is this minus half the body height. */
const WINDOW_ROW_Y_ABOVE_GROUND = 2.35;

/**
 * Shared medical red material for cross emblems. Never mutated: seed
 * variation clones it before recoloring so one facility's color never
 * leaks to another (same discipline as the shared sign material).
 */
export const medicalAccentMaterial = new THREE.MeshStandardMaterial({
  color: ACCENT_MEDICAL,
  roughness: ACCENT_ROUGHNESS,
  metalness: ACCENT_METALNESS,
});

/**
 * Creates a low-poly medical facility mesh from a Medical entity.
 *
 * The facility consists of:
 * - A box body (walls) using the warm cream building material.
 * - A flat roof slab with a slight overhang (terracotta).
 * - A medical red cross emblem standing on the roof toward the south
 *   side, the civic silhouette marker that reads as "care facility"
 *   from a distance.
 * - An entrance canopy on the south (entry) face: a slab on two posts,
 *   an entrance door, and a platform.
 * - A window row on all four faces flanking the entrance.
 *
 * Facade attachments are children of the body mesh so seed-based
 * variation (see `varyMedical`) can scale the body and have the roof,
 * emblem, and canopy follow. Coordinates below are body-local: the body
 * origin is its center, so the wall top is at +height/2 and the ground
 * is at -height/2. Dimensions are derived from `medical.dimensions`.
 * The group is positioned at `medical.position`.
 *
 * @param medical - The Medical entity to generate a mesh for.
 * @returns A THREE.Group containing the facility geometry.
 */
export function createMedicalMesh(medical: Medical): THREE.Group {
  const group = new THREE.Group();
  group.name = `medical-${medical.id}`;

  const { width, depth, height } = medical.dimensions;
  const wallTopY = height / 2;
  const groundY = -height / 2;

  // Walls: a box centered at y = height/2 so bottom is at y = 0.
  const bodyGeometry = new THREE.BoxGeometry(width, height, depth);
  const body = new THREE.Mesh(bodyGeometry, buildingMaterial);
  body.name = "medical-body";
  body.position.set(0, wallTopY, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Roof: flat slab with a small overhang, sitting on top of the walls.
  const roofGeometry = new THREE.BoxGeometry(
    width + 0.4,
    ROOF_SLAB_THICKNESS,
    depth + 0.4
  );
  const roof = new THREE.Mesh(roofGeometry, roofMaterial);
  roof.name = "medical-roof";
  roof.position.set(0, wallTopY + ROOF_SLAB_THICKNESS / 2, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  body.add(roof);

  // Medical cross emblem on the roof, toward the south (entry) side.
  body.add(createMedicalEmblem(false, depth / 4, wallTopY));

  // Window row on all four faces, flanking the entrance on the south.
  body.add(createWindowRow(width, depth, height));

  // Entrance canopy: slab on two posts in front of the door.
  body.add(createCanopy(depth, wallTopY));

  // Entrance door centered on the south face at ground level.
  const doorGeometry = new THREE.BoxGeometry(DOOR_WIDTH, DOOR_HEIGHT, 0.1);
  const door = new THREE.Mesh(doorGeometry, trunkMaterial);
  door.name = "medical-door";
  door.position.set(0, groundY + DOOR_HEIGHT / 2, depth / 2 + 0.05);
  door.castShadow = false;
  door.receiveShadow = false;
  body.add(door);

  // Platform slab in front of the door.
  const platformGeometry = new THREE.BoxGeometry(CANOPY_WIDTH + 0.4, 0.18, 1.4);
  const platform = new THREE.Mesh(platformGeometry, buildingMaterial);
  platform.name = "medical-platform";
  platform.position.set(0, groundY + 0.09, depth / 2 + 0.7);
  platform.castShadow = false;
  platform.receiveShadow = true;
  body.add(platform);

  // Position the entire group at the facility's world position.
  group.position.set(
    medical.position.x,
    medical.position.y,
    medical.position.z
  );

  return group;
}

/**
 * Builds the medical red cross emblem: two crossed bars in the shared
 * medical red material.
 *
 * On the roof (`onFacade` false) the emblem stands vertically on the
 * roof slab, centered at body-local Z `z`. On the facade (`onFacade`
 * true) it is flush against the wall at body-local Z `z`, pushed
 * outward from the wall by the sign of `z`.
 *
 * @param onFacade - True to mount on a wall face, false for the roof.
 * @param z - Body-local Z of the wall face the emblem mounts on.
 * @param wallTopY - Body-local Y of the wall top (roof base when on roof).
 * @returns A THREE.Group named "medical-emblem".
 */
export function createMedicalEmblem(
  onFacade: boolean,
  z: number,
  wallTopY: number
): THREE.Group {
  const emblem = new THREE.Group();
  emblem.name = "medical-emblem";

  const vertical = new THREE.Mesh(
    new THREE.BoxGeometry(
      EMBLEM_BAR_THICKNESS,
      EMBLEM_ARM_LENGTH,
      EMBLEM_BAR_THICKNESS
    ),
    medicalAccentMaterial
  );
  const horizontal = new THREE.Mesh(
    new THREE.BoxGeometry(
      EMBLEM_ARM_LENGTH,
      EMBLEM_BAR_THICKNESS,
      EMBLEM_BAR_THICKNESS
    ),
    medicalAccentMaterial
  );
  vertical.castShadow = true;
  vertical.receiveShadow = true;
  horizontal.castShadow = true;
  horizontal.receiveShadow = true;

  if (onFacade) {
    // Flush bars against the wall, crossing at the emblem center, just
    // outside the wall face.
    emblem.add(vertical, horizontal);
    emblem.position.set(0, wallTopY - 0.9, z + Math.sign(z) * 0.12);
  } else {
    // Standing emblem: bars raised above the roof slab, crossing at
    // the emblem center.
    const centerY = wallTopY + ROOF_SLAB_THICKNESS + EMBLEM_ARM_LENGTH / 2;
    vertical.position.set(0, centerY, 0);
    horizontal.position.set(0, centerY, 0);
    emblem.add(vertical, horizontal);
    emblem.position.set(0, 0, z);
  }

  return emblem;
}

/**
 * Builds the entrance canopy: a slab on two posts in front of the south
 * (entry) face, with the slab just above the door top.
 *
 * @param depth - Body depth (Z extent), used to place the canopy on the
 *   south face.
 * @param wallTopY - Body-local Y of the wall top; the body-local ground
 *   plane is -wallTopY.
 * @returns A THREE.Group named "medical-canopy".
 */
export function createCanopy(depth: number, wallTopY: number): THREE.Group {
  const canopy = new THREE.Group();
  canopy.name = "medical-canopy";

  const groundY = -wallTopY;
  const canopyY = groundY + DOOR_HEIGHT + 0.3;
  const postHeight = canopyY - CANOPY_THICKNESS / 2 - groundY;
  const slabZ = depth / 2 + 0.85;
  const postZ = depth / 2 + 1.5;

  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(CANOPY_WIDTH, CANOPY_THICKNESS, CANOPY_DEPTH),
    roofMaterial
  );
  slab.name = "medical-canopy-slab";
  slab.position.set(0, canopyY, slabZ);
  slab.castShadow = true;
  slab.receiveShadow = true;
  canopy.add(slab);

  const postGeometry = new THREE.BoxGeometry(0.18, postHeight, 0.18);
  const postX = CANOPY_WIDTH / 2 - 0.3;
  for (const side of [-1, 1] as const) {
    const post = new THREE.Mesh(postGeometry, trunkMaterial);
    post.name =
      side === -1 ? "medical-canopy-post-west" : "medical-canopy-post-east";
    post.position.set(side * postX, groundY + postHeight / 2, postZ);
    post.castShadow = true;
    post.receiveShadow = true;
    canopy.add(post);
  }

  return canopy;
}

/**
 * Builds the inset window row for the medical body.
 *
 * One row of panes at `WINDOW_ROW_Y_ABOVE_GROUND` on all four faces. On
 * the south (+Z) face, panes that would collide with the entrance door
 * and canopy are omitted. Geometry is shared across all panes
 * (repeated sub-parts). Coordinates are body-local.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param height - Body height, used to convert the above-ground window
 *   row height into body-local coordinates.
 * @returns A THREE.Group named "medical-windows" containing the panes.
 */
export function createWindowRow(
  width: number,
  depth: number,
  height: number
): THREE.Group {
  const windows = new THREE.Group();
  windows.name = "medical-windows";

  const paneGeometry = new THREE.BoxGeometry(
    WINDOW_WIDTH,
    WINDOW_HEIGHT,
    WINDOW_INSET
  );
  const doorClearance = DOOR_WIDTH / 2 + WINDOW_WIDTH / 2 + 0.3;

  const addPane = (x: number, z: number, rotationY: number): void => {
    const pane = new THREE.Mesh(paneGeometry, windowMaterial);
    pane.position.set(x, WINDOW_ROW_Y_ABOVE_GROUND - height / 2, z);
    pane.rotation.y = rotationY;
    pane.castShadow = false;
    pane.receiveShadow = false;
    windows.add(pane);
  };

  // South (+Z) and north (-Z) faces: panes spread along X.
  const columnsX = Math.max(2, Math.round(width / 2.5));
  const spacingX = width / columnsX;
  for (let col = 0; col < columnsX; col++) {
    const x = (col + 0.5) * spacingX - width / 2;
    // Skip the ground-level panes on the south face: the door and
    // canopy occupy that spot.
    if (Math.abs(x) < doorClearance) {
      continue;
    }
    addPane(x, depth / 2 + WINDOW_INSET / 2, 0);
    addPane(x, -(depth / 2 + WINDOW_INSET / 2), 0);
  }

  // East (+X) and west (-X) faces: panes spread along Z.
  const columnsZ = Math.max(2, Math.round(depth / 2.5));
  const spacingZ = depth / columnsZ;
  for (let col = 0; col < columnsZ; col++) {
    const z = (col + 0.5) * spacingZ - depth / 2;
    addPane(width / 2 + WINDOW_INSET / 2, z, Math.PI / 2);
    addPane(-(width / 2 + WINDOW_INSET / 2), z, Math.PI / 2);
  }

  return windows;
}
