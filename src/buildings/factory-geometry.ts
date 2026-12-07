import * as THREE from "three";
import type { Factory } from "./factory-types.js";
import {
  buildingMaterial,
  roofMaterial,
  windowMaterial,
  signMaterial,
  trunkMaterial,
} from "../render/materials.js";

/** Thickness of the flat roof slab sitting on top of the body. */
export const ROOF_SLAB_THICKNESS = 0.3;

/** Height of one chimney stack (world units). */
export const CHIMNEY_HEIGHT = 2.2;

/** Number of teeth on the sawtooth roof style. */
export const SAWTOOTH_TEETH = 3;

/**
 * Creates a low-poly factory mesh from a Factory entity.
 *
 * The factory consists of:
 * - A box body (walls) using the warm cream building material.
 * - A flat roof slab with a slight overhang (terracotta); the sawtooth
 *   roof style is swapped in by procedural variation.
 * - Two chimney stacks (dark warm brown) toward the north side.
 * - A wide industrial door on the south (entry) face.
 * - A signage band above the door and clerestory window panes flanking
 *   it (bright blue glass), plus window panes on the side faces.
 *
 * Dimensions are derived from `factory.dimensions`. The group is
 * positioned at `factory.position` so it sits correctly in the world.
 *
 * Every roof, chimney, and facade attachment is a child of the body mesh
 * so procedural variation can rescale the body without breaking their
 * alignment.
 *
 * @param factory - The Factory entity to generate a mesh for.
 * @returns A THREE.Group containing the factory geometry.
 */
export function createFactoryMesh(factory: Factory): THREE.Group {
  const group = new THREE.Group();
  group.name = `factory-${factory.id}`;

  const { width, depth, height } = factory.dimensions;
  const wallTopY = height / 2; // Body-local Y of the wall top.

  // Body: a box centered at y = height/2 so the bottom is at y = 0.
  const bodyGeometry = new THREE.BoxGeometry(width, height, depth);
  const body = new THREE.Mesh(bodyGeometry, buildingMaterial);
  body.name = "factory-body";
  body.position.set(0, wallTopY, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Roof: flat slab with a small overhang, sitting on top of the walls.
  body.add(createFlatRoof(width, depth, wallTopY));

  // Chimneys: two stacks toward the north (-Z) side of the roof.
  body.add(createChimney(-1.2, -depth / 4, wallTopY, "factory-chimney-0"));
  body.add(createChimney(1.2, -depth / 4, wallTopY, "factory-chimney-1"));

  // Door: a wide industrial inset on the south face, centered.
  const doorGeometry = new THREE.BoxGeometry(2.4, 2.6, 0.12);
  const door = new THREE.Mesh(doorGeometry, trunkMaterial);
  door.name = "factory-door";
  door.position.set(0, 1.3 - wallTopY, depth / 2 + 0.06);
  body.add(door);

  // Signage band above the door on the south face.
  const signGeometry = new THREE.BoxGeometry(width * 0.5, 0.6, 0.15);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "factory-sign";
  sign.position.set(0, 3.2 - wallTopY, depth / 2 + 0.075);
  body.add(sign);

  // Clerestory windows: panes flanking the signage band on the south
  // face, plus two panes per side face.
  const windows = new THREE.Group();
  windows.name = "factory-windows";
  const southPaneGeometry = new THREE.BoxGeometry(1.5, 0.9, 0.1);
  const sidePaneGeometry = new THREE.BoxGeometry(0.1, 0.9, 1.5);
  const paneY = 3.2 - wallTopY;

  const paneSpecs: Array<[THREE.BoxGeometry, number, number, number]> = [
    [southPaneGeometry, -3.4, paneY, depth / 2 + 0.05],
    [southPaneGeometry, 3.4, paneY, depth / 2 + 0.05],
    [sidePaneGeometry, width / 2 + 0.05, paneY, -1.8],
    [sidePaneGeometry, width / 2 + 0.05, paneY, 1.8],
    [sidePaneGeometry, -(width / 2 + 0.05), paneY, -1.8],
    [sidePaneGeometry, -(width / 2 + 0.05), paneY, 1.8],
  ];
  for (const [geometry, x, y, z] of paneSpecs) {
    const pane = new THREE.Mesh(geometry, windowMaterial);
    pane.position.set(x, y, z);
    pane.castShadow = false;
    pane.receiveShadow = false;
    windows.add(pane);
  }
  body.add(windows);

  // Position the entire group at the factory's world position.
  group.position.set(
    factory.position.x,
    factory.position.y,
    factory.position.z
  );

  return group;
}

/**
 * Creates the flat roof slab for a factory body.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param wallTopY - Body-local Y of the wall top.
 * @returns A mesh named "factory-roof".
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
  roof.name = "factory-roof";
  roof.position.set(0, wallTopY + ROOF_SLAB_THICKNESS / 2, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  return roof;
}

/**
 * Creates a sawtooth (north-light) roof style for a factory body.
 *
 * A row of tilted slabs spans the roof, each rising toward the north so
 * the silhouette reads as an industrial workshop rather than a shop.
 * Each slab's low edge is seated into the wall top and a vertical riser
 * closes its high edge down to the wall top, so no gap is visible.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param wallTopY - Body-local Y of the wall top.
 * @returns A group named "factory-roof" containing the tilted slabs.
 */
export function createSawtoothRoof(
  width: number,
  depth: number,
  wallTopY: number
): THREE.Group {
  const roof = new THREE.Group();
  roof.name = "factory-roof";

  const toothDepth = (depth + 0.4) / SAWTOOTH_TEETH;
  const slabLength = toothDepth * 1.1;
  const slabThickness = 0.15;
  const tilt = 0.35; // Radians; > 0 lowers the +Z (south) edge.
  const halfL = slabLength / 2;

  // Seat the slab's low (south) edge 0.1 below the wall top so each tooth
  // intersects the walls instead of hovering above them.
  const lowEdgeY = wallTopY - 0.1;
  const slabY =
    lowEdgeY + halfL * Math.sin(tilt) - (slabThickness / 2) * Math.cos(tilt);
  // The high (north) edge top surface, used to size the riser that closes
  // the gap between the slab and the wall top.
  const highEdgeY = lowEdgeY + slabLength * Math.sin(tilt);
  const highEdgeZ = -halfL * Math.cos(tilt); // Offset from the slab center.

  const slabGeometry = new THREE.BoxGeometry(
    width + 0.2,
    slabThickness,
    slabLength
  );
  const riserGeometry = new THREE.BoxGeometry(
    width + 0.2,
    highEdgeY - wallTopY + 0.3,
    0.16
  );
  for (let i = 0; i < SAWTOOTH_TEETH; i++) {
    const zc = -depth / 2 - 0.2 + (i + 0.5) * toothDepth;
    const slab = new THREE.Mesh(slabGeometry, roofMaterial);
    slab.rotation.x = tilt;
    slab.position.set(0, slabY, zc);
    slab.castShadow = true;
    slab.receiveShadow = true;
    roof.add(slab);

    // Riser: a vertical panel at the tooth's high edge closing it down to
    // the wall top (sunk 0.2 into the wall, its top meeting the slab), so
    // no gap is visible between the tilted slab and the wall.
    const riser = new THREE.Mesh(riserGeometry, roofMaterial);
    riser.position.set(0, (wallTopY - 0.2 + highEdgeY) / 2, zc + highEdgeZ);
    riser.castShadow = true;
    riser.receiveShadow = true;
    roof.add(riser);
  }

  return roof;
}

/**
 * Creates one chimney stack for a factory roof.
 *
 * The stack is a low-poly tapered cylinder in the trunk brown, rising
 * from the wall top so it reads as penetrating the roof. The base is
 * sunk 0.25 below the wall top so the stack stays embedded under either
 * the flat slab or the sawtooth slabs.
 *
 * @param x - Body-local X offset from the body center.
 * @param z - Body-local Z offset from the body center.
 * @param wallTopY - Body-local Y of the wall top.
 * @param name - Object name used to find the chimney during variation.
 * @returns A mesh named `name`.
 */
export function createChimney(
  x: number,
  z: number,
  wallTopY: number,
  name: string
): THREE.Mesh {
  const chimneyGeometry = new THREE.CylinderGeometry(
    0.35,
    0.45,
    CHIMNEY_HEIGHT,
    6
  );
  const chimney = new THREE.Mesh(chimneyGeometry, trunkMaterial);
  chimney.name = name;
  chimney.position.set(x, wallTopY + CHIMNEY_HEIGHT / 2 - 0.25, z);
  chimney.castShadow = true;
  chimney.receiveShadow = true;
  return chimney;
}
