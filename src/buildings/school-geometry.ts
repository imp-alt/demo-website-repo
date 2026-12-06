import * as THREE from "three";
import type { School } from "./school-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  windowMaterial,
  signMaterial,
} from "../render/materials.js";

/** Rise of the pitched gable roof above the wall top. */
export const GABLE_HEIGHT = 1.8;

/** Thickness of one roof slab. */
const ROOF_SLAB_THICKNESS = 0.22;

/** Extra slab length past the slope so the roof overhangs the walls. */
const ROOF_OVERHANG = 0.25;

/** Width of the clock/bell tower shaft. */
const TOWER_WIDTH = 2.2;

/** Height of the clock/bell tower shaft above the wall top. */
const TOWER_HEIGHT = 3.4;

/** Window pane dimensions (width, height, inset thickness). */
const WINDOW_WIDTH = 1.0;
const WINDOW_HEIGHT = 1.3;
const WINDOW_INSET = 0.1;

/** Entrance door dimensions on the south face. */
const DOOR_WIDTH = 2.4;
const DOOR_HEIGHT = 2.6;

/** Window row height above the ground plane; panes are children of the
 * body, so the body-local value is this minus half the body height. */
const WINDOW_ROW_Y_ABOVE_GROUND = 2.35;

/**
 * Creates a low-poly civic school mesh from a School entity.
 *
 * The school consists of:
 * - A wide box body (walls) using the warm cream building material.
 * - A pitched gable roof (two tilted terracotta slabs) rising to a ridge
 *   along the width, distinguishing it from the flat-roofed commercial
 *   blocks and the pyramid-roofed houses.
 * - A clock/bell tower on the south side with a pyramid cap and a warm
 *   clock face, the civic silhouette marker.
 * - A window row on all four faces flanking the entrance, an entrance
 *   door with a platform, and a signage band on the south face.
 *
 * Facade attachments are children of the body mesh so seed-based
 * variation (see `varySchool`) can scale the body and have the roof,
 * tower, and storefront follow. Coordinates below are body-local: the
 * body origin is its center, so the wall top is at +height/2 and the
 * ground is at -height/2. Dimensions are derived from
 * `school.dimensions`. The group is positioned at `school.position`.
 *
 * @param school - The School entity to generate a mesh for.
 * @returns A THREE.Group containing the school geometry.
 */
export function createSchoolMesh(school: School): THREE.Group {
  const group = new THREE.Group();
  group.name = `school-${school.id}`;

  const { width, depth, height } = school.dimensions;
  const wallTopY = height / 2;
  const groundY = -height / 2;

  // Walls: a box centered at y = height/2 so bottom is at y = 0.
  const bodyGeometry = new THREE.BoxGeometry(width, height, depth);
  const body = new THREE.Mesh(bodyGeometry, buildingMaterial);
  body.name = "school-body";
  body.position.set(0, wallTopY, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Pitched gable roof: two tilted slabs meeting at a ridge along X.
  body.add(createPitchedRoof(width, depth, wallTopY));

  // Clock/bell tower above the entrance side of the roof.
  body.add(createTower(depth / 4, wallTopY));

  // Window row on all four faces, flanking the entrance on the south.
  body.add(createWindowRow(width, depth, height));

  // Entrance door centered on the south face at ground level.
  const doorGeometry = new THREE.BoxGeometry(DOOR_WIDTH, DOOR_HEIGHT, 0.1);
  const door = new THREE.Mesh(doorGeometry, trunkMaterial);
  door.name = "school-door";
  door.position.set(0, groundY + DOOR_HEIGHT / 2, depth / 2 + 0.05);
  door.castShadow = false;
  door.receiveShadow = false;
  body.add(door);

  // Platform slab in front of the door.
  const platformGeometry = new THREE.BoxGeometry(DOOR_WIDTH + 1.0, 0.18, 1.4);
  const platform = new THREE.Mesh(platformGeometry, buildingMaterial);
  platform.name = "school-platform";
  platform.position.set(0, groundY + 0.09, depth / 2 + 0.7);
  platform.castShadow = false;
  platform.receiveShadow = true;
  body.add(platform);

  // Signage band above the door on the south face.
  const signGeometry = new THREE.BoxGeometry(width * 0.5, 0.5, 0.15);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "school-sign";
  sign.position.set(0, groundY + DOOR_HEIGHT + 0.45, depth / 2 + 0.075);
  sign.castShadow = false;
  sign.receiveShadow = false;
  body.add(sign);

  // Position the entire group at the school's world position.
  group.position.set(school.position.x, school.position.y, school.position.z);

  return group;
}

/**
 * Builds the pitched gable roof: two terracotta slabs tilted to meet at a
 * ridge running along the width (X) at `wallTopY + GABLE_HEIGHT`.
 *
 * @param width - Body width (X extent); the ridge runs along it.
 * @param depth - Body depth (Z extent); the eaves sit over the long faces.
 * @param wallTopY - Body-local Y of the wall top (eave height).
 * @returns A THREE.Group named "school-roof" holding the two slabs.
 */
export function createPitchedRoof(
  width: number,
  depth: number,
  wallTopY: number
): THREE.Group {
  const roof = new THREE.Group();
  roof.name = "school-roof";

  const halfDepth = depth / 2;
  const slopeLength =
    Math.sqrt(halfDepth * halfDepth + GABLE_HEIGHT * GABLE_HEIGHT) +
    ROOF_OVERHANG;
  const tilt = Math.atan2(GABLE_HEIGHT, halfDepth);

  // One slab geometry shared by both slopes (repeated sub-part).
  const slabGeometry = new THREE.BoxGeometry(
    width + 0.5,
    ROOF_SLAB_THICKNESS,
    slopeLength
  );

  for (const side of [1, -1] as const) {
    const slab = new THREE.Mesh(slabGeometry, roofMaterial);
    slab.name = side === 1 ? "school-roof-south" : "school-roof-north";
    // Positive X rotation tips the +Z end down, so each slab slopes from
    // the ridge down to its eave.
    slab.position.set(0, wallTopY + GABLE_HEIGHT / 2, (side * depth) / 4);
    slab.rotation.x = side * tilt;
    slab.castShadow = true;
    slab.receiveShadow = true;
    roof.add(slab);
  }

  return roof;
}

/**
 * Builds the clock/bell tower: a cream shaft, a roof-colored cap, and a
 * warm-yellow clock face on the south side of the shaft.
 *
 * @param z - Body-local Z position of the tower center.
 * @param wallTopY - Body-local Y of the wall top (tower base).
 * @returns A THREE.Group named "school-tower".
 */
export function createTower(z: number, wallTopY: number): THREE.Group {
  const tower = new THREE.Group();
  tower.name = "school-tower";
  tower.position.set(0, wallTopY, z);

  const shaft = new THREE.Mesh(
    new THREE.BoxGeometry(TOWER_WIDTH, TOWER_HEIGHT, TOWER_WIDTH),
    buildingMaterial
  );
  shaft.name = "school-tower-shaft";
  shaft.position.set(0, TOWER_HEIGHT / 2, 0);
  shaft.castShadow = true;
  shaft.receiveShadow = true;
  tower.add(shaft);

  const cap = createTowerCap(false);
  tower.add(cap);

  // Clock face: a shallow disc facing south (+Z) on the shaft.
  const clock = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.55, 0.12, 16),
    signMaterial
  );
  clock.name = "school-clock";
  clock.rotation.x = Math.PI / 2;
  clock.position.set(0, TOWER_HEIGHT - 0.7, TOWER_WIDTH / 2 + 0.02);
  clock.castShadow = false;
  clock.receiveShadow = false;
  tower.add(clock);

  return tower;
}

/**
 * Builds the tower cap: a pyramid by default, or a flat cornice when
 * `flat` is set. Seed variation swaps between the two.
 *
 * @param flat - True for the flat cornice, false for the pyramid.
 * @returns A THREE.Mesh named "school-tower-cap".
 */
export function createTowerCap(flat: boolean): THREE.Mesh {
  let cap: THREE.Mesh;
  if (flat) {
    cap = new THREE.Mesh(
      new THREE.BoxGeometry(TOWER_WIDTH + 0.4, 0.3, TOWER_WIDTH + 0.4),
      roofMaterial
    );
    cap.position.set(0, TOWER_HEIGHT + 0.15, 0);
  } else {
    cap = new THREE.Mesh(
      new THREE.ConeGeometry(TOWER_WIDTH / 2 + 0.25, 1.2, 4),
      roofMaterial
    );
    cap.rotation.y = Math.PI / 4; // Align pyramid edges with the shaft.
    cap.position.set(0, TOWER_HEIGHT + 0.6, 0);
  }
  cap.name = "school-tower-cap";
  cap.castShadow = true;
  cap.receiveShadow = true;
  return cap;
}

/**
 * Builds the inset window row for the school body.
 *
 * One row of panes at `WINDOW_ROW_Y_ABOVE_GROUND` on all four faces. On
 * the south (+Z) face, panes that would collide with the entrance door
 * and platform are omitted. Geometry is shared across all panes
 * (repeated sub-parts). Coordinates are body-local.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param height - Body height, used to convert the above-ground window
 *   row height into body-local coordinates.
 * @returns A THREE.Group named "school-windows" containing the panes.
 */
export function createWindowRow(
  width: number,
  depth: number,
  height: number
): THREE.Group {
  const windows = new THREE.Group();
  windows.name = "school-windows";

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
    // signage band occupy that spot.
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
