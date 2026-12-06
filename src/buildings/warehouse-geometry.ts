import * as THREE from "three";
import type { Warehouse } from "./warehouse-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  roadMaterial,
  signMaterial,
} from "../render/materials.js";

/** Base silo height (world units); procedural variation scales this. */
export const SILO_HEIGHT = 7;

/** Distance from the body's east face to the silo cluster centre. */
export const SILO_OFFSET = 2.4;

/** Silo cylinder radius (world units). */
const SILO_RADIUS = 1.3;

/** Spacing between silo centres along Z within one cluster. */
const SILO_SPACING = 3.2;

/** Cone cap dimensions on top of each silo. */
const SILO_CAP_RADIUS = 1.45;
const SILO_CAP_HEIGHT = 1.2;

/** Roll-up door dimensions on the loading dock. */
const DOOR_WIDTH = 2.4;
const DOOR_HEIGHT = 3.2;
const DOOR_INSET = 0.15;

/** Spacing between adjacent dock doors along X. */
const DOOR_SPACING = 3.2;

/** Loading dock platform dimensions. */
const DOCK_PLATFORM_HEIGHT = 0.9;
const DOCK_PLATFORM_DEPTH = 2.2;

/** Signage panel dimensions (height, inset thickness). */
const SIGN_HEIGHT = 0.8;
const SIGN_INSET = 0.18;

/**
 * Builds the south-face loading dock: a raised platform with roll-up
 * doors, one per bay.
 *
 * Positions are body-local (the dock is parented to the body mesh, whose
 * origin is at its centre), so the dock follows the body when procedural
 * variation rescales it.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param height - Body height (Y extent).
 * @param doorCount - Number of roll-up doors (at least 1).
 * @returns A THREE.Group named "warehouse-dock".
 */
export function createLoadingDock(
  width: number,
  depth: number,
  height: number,
  doorCount: number
): THREE.Group {
  const dock = new THREE.Group();
  dock.name = "warehouse-dock";

  const bays = Math.max(1, doorCount);
  const dockWidth = Math.min(width - 2, bays * DOOR_SPACING + 1.2);

  // Platform: a raised slab in front of the south face, in the muted
  // asphalt colour so it reads as a loading apron.
  const platformGeometry = new THREE.BoxGeometry(
    dockWidth,
    DOCK_PLATFORM_HEIGHT,
    DOCK_PLATFORM_DEPTH
  );
  const platform = new THREE.Mesh(platformGeometry, roadMaterial);
  platform.name = "warehouse-dock-platform";
  platform.position.set(
    0,
    DOCK_PLATFORM_HEIGHT / 2 - height / 2,
    depth / 2 + DOCK_PLATFORM_DEPTH / 2
  );
  platform.castShadow = true;
  platform.receiveShadow = true;
  dock.add(platform);

  // Roll-up doors: dark wood insets standing on the platform, centred
  // across the dock width.
  const doorGeometry = new THREE.BoxGeometry(
    DOOR_WIDTH,
    DOOR_HEIGHT,
    DOOR_INSET
  );
  for (let i = 0; i < bays; i++) {
    const door = new THREE.Mesh(doorGeometry, trunkMaterial);
    door.name = `warehouse-dock-door-${i}`;
    const x = (i - (bays - 1) / 2) * DOOR_SPACING;
    door.position.set(
      x,
      DOCK_PLATFORM_HEIGHT + DOOR_HEIGHT / 2 - height / 2,
      depth / 2 + DOOR_INSET / 2
    );
    dock.add(door);
  }

  return dock;
}

/**
 * Builds a cluster of storage silos standing beside the body.
 *
 * Silos live in their own sub-group so rescaling the body under variation
 * does not distort them; the caller positions the group clear of the
 * body's east face.
 *
 * @param count - Number of silos (at least 1).
 * @param siloHeight - Cylinder height in world units.
 * @param capped - Whether each silo gets a conical cap.
 * @param xOffset - X position of the cluster centre (east of the body).
 * @returns A THREE.Group named "warehouse-silos".
 */
export function createSilos(
  count: number,
  siloHeight: number,
  capped: boolean,
  xOffset: number
): THREE.Group {
  const silos = new THREE.Group();
  silos.name = "warehouse-silos";
  silos.position.set(xOffset, 0, 0);

  const bays = Math.max(1, count);
  const bodyGeometry = new THREE.CylinderGeometry(
    SILO_RADIUS,
    SILO_RADIUS,
    siloHeight,
    8
  );
  const capGeometry = new THREE.ConeGeometry(
    SILO_CAP_RADIUS,
    SILO_CAP_HEIGHT,
    8
  );

  for (let i = 0; i < bays; i++) {
    const z = (i - (bays - 1) / 2) * SILO_SPACING;

    const silo = new THREE.Mesh(bodyGeometry, buildingMaterial);
    silo.name = `warehouse-silo-${i}`;
    silo.position.set(0, siloHeight / 2, z);
    silo.castShadow = true;
    silo.receiveShadow = true;
    silos.add(silo);

    if (capped) {
      const cap = new THREE.Mesh(capGeometry, roofMaterial);
      cap.name = `warehouse-silo-cap-${i}`;
      cap.position.set(0, siloHeight + SILO_CAP_HEIGHT / 2, z);
      cap.castShadow = true;
      silos.add(cap);
    }
  }

  return silos;
}

/**
 * Creates a low-poly warehouse mesh from a Warehouse entity.
 *
 * The warehouse consists of:
 * - A wide box body (walls) using the warm cream building material.
 * - A flat roof slab with a slight overhang (terracotta roof material).
 * - A south-face loading dock: a raised platform with roll-up doors
 *   facing the entry point (where vehicles load and unload).
 * - A storage silo cluster on the east side (storage-facility silhouette).
 * - A signage panel on the south face above the dock doors (warm yellow
 *   accent).
 * - A personnel door on the north face marking the exit point.
 *
 * Dimensions are derived from `warehouse.dimensions`. The group is
 * positioned at `warehouse.position` so it sits correctly in the world.
 *
 * Facade attachments (roof, dock, sign, exit door) are children of the
 * body mesh so procedural variation can rescale the body without breaking
 * their alignment. Silos live in their own sub-group so rescaling does not
 * distort them; the variation module repositions that sub-group.
 *
 * @param warehouse - The Warehouse entity to generate a mesh for.
 * @returns A THREE.Group containing the warehouse geometry.
 */
export function createWarehouseMesh(warehouse: Warehouse): THREE.Group {
  const group = new THREE.Group();
  group.name = `warehouse-${warehouse.id}`;

  const { width, depth, height } = warehouse.dimensions;

  // Body: a wide box centered at y = height/2 so the bottom sits at y = 0.
  const bodyGeometry = new THREE.BoxGeometry(width, height, depth);
  const body = new THREE.Mesh(bodyGeometry, buildingMaterial);
  body.name = "warehouse-body";
  body.position.set(0, height / 2, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Roof: a flat slab with a slight overhang, sitting on top of the body.
  // Positions below are body-local: the body origin is at its centre.
  const roofGeometry = new THREE.BoxGeometry(width + 0.6, 0.3, depth + 0.6);
  const roof = new THREE.Mesh(roofGeometry, roofMaterial);
  roof.name = "warehouse-roof";
  roof.position.set(0, height / 2 + 0.15, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  body.add(roof);

  // Loading dock with two roll-up doors on the south face; the entity's
  // entry point sits on the dock apron.
  body.add(createLoadingDock(width, depth, height, 2));

  // Signage panel above the dock doors, just below the roof slab.
  const signWidth = Math.min(width * 0.6, 7.2);
  const signGeometry = new THREE.BoxGeometry(
    signWidth,
    SIGN_HEIGHT,
    SIGN_INSET
  );
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "warehouse-sign";
  sign.position.set(0, height / 2 - 0.45, depth / 2 + SIGN_INSET / 2);
  body.add(sign);

  // Personnel door on the north face, centred on the exit point.
  const exitDoorGeometry = new THREE.BoxGeometry(1.6, 2.6, DOOR_INSET);
  const exitDoor = new THREE.Mesh(exitDoorGeometry, trunkMaterial);
  exitDoor.name = "warehouse-exit-door";
  exitDoor.position.set(0, 1.3 - height / 2, -(depth / 2 + DOOR_INSET / 2));
  body.add(exitDoor);

  // Silo cluster standing east of the body, on the ground.
  group.add(createSilos(2, SILO_HEIGHT, true, width / 2 + SILO_OFFSET));

  // Position the entire group at the warehouse's world position.
  group.position.set(
    warehouse.position.x,
    warehouse.position.y,
    warehouse.position.z
  );

  return group;
}
