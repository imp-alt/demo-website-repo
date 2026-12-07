import * as THREE from "three";
import type { Office } from "./office-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  windowMaterial,
  signMaterial,
} from "../render/materials.js";

/** Height of one office floor; window rows are spaced at this height. */
export const FLOOR_HEIGHT = 3;

/** Thickness of the flat roof slab sitting on top of the body. */
export const ROOF_SLAB_THICKNESS = 0.25;

/** Height of the parapet rim around the flat roof. */
export const PARAPET_HEIGHT = 0.45;

/** Window pane dimensions (width, height, inset thickness). */
const WINDOW_WIDTH = 1.0;
const WINDOW_HEIGHT = 1.4;
const WINDOW_INSET = 0.1;

/** Door dimensions on the south (entrance) face. */
const DOOR_WIDTH = 1.6;
const DOOR_HEIGHT = 2.2;

/**
 * Creates a low-poly multi-story office mesh from an Office entity.
 *
 * The office consists of:
 * - A box body (walls) using the warm cream building material.
 * - A flat roof slab (terracotta) with a parapet rim in the wall colour,
 *   giving the commercial silhouette that distinguishes it from houses.
 * - A grid of inset window panes on all four faces using the bright blue
 *   window material; the ground-floor centre pane of the entrance face is
 *   omitted so the door reads clearly.
 * - An entrance door (dark warm brown) and a signage band (warm yellow)
 *   on the south face.
 *
 * Dimensions are derived from `office.dimensions`. The group is positioned
 * at `office.position` so it sits correctly in the world.
 *
 * @param office - The Office entity to generate a mesh for.
 * @returns A THREE.Group containing the office geometry.
 */
export function createOfficeMesh(office: Office): THREE.Group {
  const group = new THREE.Group();
  group.name = `office-${office.id}`;

  const { width, depth, height } = office.dimensions;
  const floors = Math.max(1, Math.round(height / FLOOR_HEIGHT));

  // Walls: a box centered at y = height/2 so bottom is at y = 0.
  const bodyGeometry = new THREE.BoxGeometry(width, height, depth);
  const body = new THREE.Mesh(bodyGeometry, buildingMaterial);
  body.name = "office-body";
  body.position.set(0, height / 2, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Flat roof slab, slightly larger than the body for a crown edge.
  const roofGeometry = new THREE.BoxGeometry(
    width + 0.4,
    ROOF_SLAB_THICKNESS,
    depth + 0.4
  );
  const roof = new THREE.Mesh(roofGeometry, roofMaterial);
  roof.name = "office-roof";
  roof.position.set(0, height + ROOF_SLAB_THICKNESS / 2, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  group.add(roof);

  // Parapet rim: four thin rails around the roof edge, in the wall colour.
  const parapet = new THREE.Group();
  parapet.name = "office-parapet";
  const railThickness = 0.2;
  const longRailX = new THREE.BoxGeometry(
    width + 0.4,
    PARAPET_HEIGHT,
    railThickness
  );
  const longRailZ = new THREE.BoxGeometry(
    railThickness,
    PARAPET_HEIGHT,
    depth + 0.4
  );
  const railSpecs: Array<[THREE.BoxGeometry, number, number]> = [
    [longRailX, 0, depth / 2 + 0.1],
    [longRailX, 0, -(depth / 2 + 0.1)],
    [longRailZ, width / 2 + 0.1, 0],
    [longRailZ, -(width / 2 + 0.1), 0],
  ];
  for (const [geometry, x, z] of railSpecs) {
    const rail = new THREE.Mesh(geometry, buildingMaterial);
    rail.position.set(x, PARAPET_HEIGHT / 2, z);
    rail.castShadow = true;
    rail.receiveShadow = true;
    parapet.add(rail);
  }
  parapet.position.set(0, height + ROOF_SLAB_THICKNESS, 0);
  group.add(parapet);

  // Window grid on all four faces.
  const columns = Math.max(2, Math.round(width / 2.5));
  group.add(createWindowGrid(width, depth, floors, columns));

  // Entrance door: centered on the south face at ground level.
  const doorGeometry = new THREE.BoxGeometry(DOOR_WIDTH, DOOR_HEIGHT, 0.1);
  const door = new THREE.Mesh(doorGeometry, trunkMaterial);
  door.name = "office-door";
  door.position.set(0, DOOR_HEIGHT / 2, depth / 2 + 0.05);
  door.castShadow = false;
  door.receiveShadow = false;
  group.add(door);

  // Signage band above the door on the south face.
  const signGeometry = new THREE.BoxGeometry(width * 0.55, 0.5, 0.15);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "office-sign";
  sign.position.set(0, DOOR_HEIGHT + 0.5, depth / 2 + 0.075);
  sign.castShadow = false;
  sign.receiveShadow = false;
  group.add(sign);

  // Position the entire group at the office's world position.
  group.position.set(office.position.x, office.position.y, office.position.z);

  return group;
}

/**
 * Builds the inset window pane grid for an office body.
 *
 * Panes are placed on all four faces, one grid per floor. On the south
 * (+Z) face, ground-floor panes that would collide with the entrance door
 * are omitted. Geometry is shared across all panes (repeated sub-parts).
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param floors - Number of floors; one window row per floor.
 * @param columns - Number of window columns per face.
 * @returns A THREE.Group named "office-windows" containing the panes.
 */
export function createWindowGrid(
  width: number,
  depth: number,
  floors: number,
  columns: number
): THREE.Group {
  const windows = new THREE.Group();
  windows.name = "office-windows";

  const paneGeometry = new THREE.BoxGeometry(
    WINDOW_WIDTH,
    WINDOW_HEIGHT,
    WINDOW_INSET
  );
  // Side panes carry the inset on X so east/west windows lie flush in
  // the wall plane instead of sticking out sideways.
  const sidePaneGeometry = new THREE.BoxGeometry(
    WINDOW_INSET,
    WINDOW_HEIGHT,
    WINDOW_WIDTH
  );
  const spacingX = width / columns;
  const spacingZ = depth / columns;

  const addPane = (
    x: number,
    y: number,
    z: number,
    geometry: THREE.BufferGeometry = paneGeometry
  ): void => {
    const pane = new THREE.Mesh(geometry, windowMaterial);
    pane.position.set(x, y, z);
    pane.castShadow = false;
    pane.receiveShadow = false;
    windows.add(pane);
  };

  for (let floor = 0; floor < floors; floor++) {
    const y = floor * FLOOR_HEIGHT + FLOOR_HEIGHT / 2;

    // South (+Z) and north (-Z) faces: panes spread along X.
    for (let col = 0; col < columns; col++) {
      const x = (col + 0.5) * spacingX - width / 2;

      // Skip the ground-floor centre pane on the south face: the door
      // and signage band occupy that spot.
      const doorClearance = DOOR_WIDTH / 2 + WINDOW_WIDTH / 2 + 0.2;
      if (floor === 0 && Math.abs(x) < doorClearance) {
        continue;
      }

      addPane(x, y, depth / 2 + WINDOW_INSET / 2);
      addPane(x, y, -(depth / 2 + WINDOW_INSET / 2));
    }

    // East (+X) and west (-X) faces: panes spread along Z.
    for (let col = 0; col < columns; col++) {
      const z = (col + 0.5) * spacingZ - depth / 2;
      addPane(width / 2 + WINDOW_INSET / 2, y, z, sidePaneGeometry);
      addPane(-(width / 2 + WINDOW_INSET / 2), y, z, sidePaneGeometry);
    }
  }

  return windows;
}
