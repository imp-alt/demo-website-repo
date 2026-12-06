import * as THREE from "three";
import type { RecreationFacility } from "./recreation-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  windowMaterial,
  signMaterial,
} from "../render/materials.js";

/** Base ridge rise of the gable roof above the wall top. */
export const ROOF_RISE = 1.5;

/** Eave overhang past the south/north walls (Z). */
export const EAVE_OVERHANG_Z = 1.2;

/** Eave overhang past the east/west walls (X). */
const EAVE_OVERHANG_X = 0.9;

/** Thickness of one roof slab. */
const ROOF_SLAB_THICKNESS = 0.24;

/** Entrance door dimensions on the south face. */
const DOOR_WIDTH = 2.0;
const DOOR_HEIGHT = 2.8;

/** Glazed bay dimensions on the south face. */
const BAY_WIDTH = 1.6;
const BAY_INSET = 0.12;
/** Clearance between the ground plane and the bottom of a glazed bay. */
const BAY_BASE_ABOVE_GROUND = 0.35;
/** Headroom left between the top of a glazed bay and the wall top. */
const BAY_HEADROOM = 1.45;

/** Veranda post cross-section and its inset below the roof underside. */
const POST_WIDTH = 0.22;
const POST_TOP_INSET = 0.25;

/** Entrance platform depth (Z) in front of the south wall. */
const PLATFORM_DEPTH = 1.6;
/** Distance from the south wall to the veranda post line. */
const POST_LINE_OFFSET = 0.9;
/** How far each end post sits in from the body edge along X. */
const POST_END_INSET = 1.0;
/** Clearance kept around the door so no post blocks the entrance. */
const POST_DOOR_CLEARANCE = DOOR_WIDTH / 2 + POST_WIDTH / 2 + 0.3;

/** Default number of veranda posts and glazed bays. */
export const DEFAULT_POST_COUNT = 6;
export const DEFAULT_BAY_COUNT = 6;

/**
 * Creates a low-poly recreational facility mesh from a RecreationFacility
 * entity.
 *
 * The facility reads as a public leisure building:
 * - A wide, low box body (walls) in the warm cream building material.
 * - A broad, low-pitched gable roof whose eaves overhang the walls on all
 *   four sides, closed at the gable ends by triangular wall panels.
 * - A row of tall glazed bays across the south (entry) face.
 * - A wood entrance door, an entrance platform, and a row of veranda
 *   posts standing under the south eave.
 * - A signage band above the bays.
 *
 * Facade attachments are children of the body mesh so seed-based
 * variation (see `varyRecreationFacility`) can scale the body and have
 * the roof, bays, and posts follow. Coordinates below are body-local: the
 * body origin is its center, so the wall top is at +height/2 and the
 * ground is at -height/2. Dimensions are derived from
 * `facility.dimensions`. The group is positioned at `facility.position`.
 *
 * @param facility - The RecreationFacility entity to generate a mesh for.
 * @returns A THREE.Group containing the facility geometry.
 */
export function createRecreationFacilityMesh(
  facility: RecreationFacility
): THREE.Group {
  const group = new THREE.Group();
  group.name = `recreation-${facility.id}`;

  const { width, depth, height } = facility.dimensions;
  const wallTopY = height / 2;
  const groundY = -height / 2;

  // Walls: a box centered at y = height/2 so the bottom is at y = 0.
  const bodyGeometry = new THREE.BoxGeometry(width, height, depth);
  const body = new THREE.Mesh(bodyGeometry, buildingMaterial);
  body.name = "recreation-body";
  body.position.set(0, wallTopY, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Broad low-pitched gable roof with deep eaves on all sides.
  body.add(createRecreationRoof(width, depth, wallTopY, ROOF_RISE));

  // Tall glazed bays across the south face, clear of the door.
  body.add(createGlazingBays(width, depth, height, DEFAULT_BAY_COUNT));

  // Wood entrance door centered on the south face at ground level.
  const doorGeometry = new THREE.BoxGeometry(DOOR_WIDTH, DOOR_HEIGHT, 0.1);
  const door = new THREE.Mesh(doorGeometry, trunkMaterial);
  door.name = "recreation-door";
  door.position.set(0, groundY + DOOR_HEIGHT / 2, depth / 2 + 0.05);
  door.castShadow = false;
  door.receiveShadow = false;
  body.add(door);

  // Entrance platform in front of the door, wide and deep enough to
  // carry every veranda post that stands on it.
  const platformGeometry = new THREE.BoxGeometry(
    width - 2 * POST_END_INSET + 1.6,
    0.18,
    PLATFORM_DEPTH
  );
  const platform = new THREE.Mesh(platformGeometry, buildingMaterial);
  platform.name = "recreation-platform";
  platform.position.set(0, groundY + 0.09, depth / 2 + PLATFORM_DEPTH / 2);
  platform.castShadow = false;
  platform.receiveShadow = true;
  body.add(platform);

  // Veranda posts under the south eave.
  body.add(createVerandaPosts(width, depth, height, DEFAULT_POST_COUNT));

  // Signage band above the glazed bays on the south face.
  const signGeometry = new THREE.BoxGeometry(width * 0.55, 0.5, 0.15);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "recreation-sign";
  sign.position.set(0, groundY + height - 0.7, depth / 2 + 0.075);
  sign.castShadow = false;
  sign.receiveShadow = false;
  body.add(sign);

  // Position the entire group at the facility's world position.
  group.position.set(
    facility.position.x,
    facility.position.y,
    facility.position.z
  );

  return group;
}

/**
 * Builds the gable roof: two low-pitched terracotta slabs meeting at a
 * ridge running along the width (X), with eaves overhanging the walls on
 * all four sides, plus a triangular wall panel closing each gable end.
 *
 * @param width - Body width (X extent); the ridge runs along it.
 * @param depth - Body depth (Z extent); the eaves run along it.
 * @param wallTopY - Body-local Y of the wall top (eave height).
 * @param rise - Ridge rise above the wall top.
 * @returns A THREE.Group named "recreation-roof".
 */
export function createRecreationRoof(
  width: number,
  depth: number,
  wallTopY: number,
  rise: number
): THREE.Group {
  const roof = new THREE.Group();
  roof.name = "recreation-roof";

  const halfSpan = depth / 2 + EAVE_OVERHANG_Z;
  const slopeLength =
    Math.sqrt(halfSpan * halfSpan + rise * rise) + ROOF_SLAB_THICKNESS;
  const tilt = Math.atan2(rise, halfSpan);

  // One slab geometry shared by both slopes (repeated sub-part).
  const slabGeometry = new THREE.BoxGeometry(
    width + 2 * EAVE_OVERHANG_X,
    ROOF_SLAB_THICKNESS,
    slopeLength
  );

  for (const side of [1, -1] as const) {
    const slab = new THREE.Mesh(slabGeometry, roofMaterial);
    slab.name = side === 1 ? "recreation-roof-south" : "recreation-roof-north";
    // Positive X rotation tips the +Z end down, so each slab slopes from
    // the ridge down to its eave.
    slab.position.set(0, wallTopY + rise / 2, (side * halfSpan) / 2);
    slab.rotation.x = side * tilt;
    slab.castShadow = true;
    slab.receiveShadow = true;
    roof.add(slab);
  }

  // Ridge beam capping the joint between the two slopes.
  const ridge = new THREE.Mesh(
    new THREE.BoxGeometry(width + 2 * EAVE_OVERHANG_X, 0.18, 0.34),
    roofMaterial
  );
  ridge.name = "recreation-roof-ridge";
  ridge.position.set(0, wallTopY + rise + 0.05, 0);
  ridge.castShadow = true;
  ridge.receiveShadow = true;
  roof.add(ridge);

  // Gable ends: flat triangular panels closing the space between the
  // wall top and the ridge, inset just inside the eave overhang.
  for (const side of [1, -1] as const) {
    roof.add(createGablePanel(depth, wallTopY, rise, side, width));
  }

  return roof;
}

/**
 * Builds one triangular gable-end panel, facing outward along X.
 *
 * @param depth - Body depth (Z extent), the panel's base width.
 * @param wallTopY - Body-local Y of the wall top (panel base).
 * @param rise - Ridge rise above the wall top (panel apex).
 * @param side - +1 for the east end, -1 for the west end.
 * @param width - Body width (X extent), used to place the panel.
 * @returns A THREE.Mesh named "recreation-gable-east"/"-west".
 */
function createGablePanel(
  depth: number,
  wallTopY: number,
  rise: number,
  side: 1 | -1,
  width: number
): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(-depth / 2, wallTopY);
  shape.lineTo(depth / 2, wallTopY);
  // The apex tucks just inside the roof slab so no sliver of sky shows
  // between the wall top and the eave at the gable end.
  shape.lineTo(0, wallTopY + rise * 0.95);
  shape.closePath();

  const panel = new THREE.Mesh(
    new THREE.ShapeGeometry(shape),
    buildingMaterial
  );
  panel.name = side === 1 ? "recreation-gable-east" : "recreation-gable-west";
  // ShapeGeometry lies in the XY plane facing +Z; rotating about Y turns
  // the shape's X axis into the world Z axis and the normal outward.
  panel.rotation.y = (side * Math.PI) / 2;
  panel.position.set((side * width) / 2 + side * 0.01, 0, 0);
  panel.castShadow = true;
  panel.receiveShadow = true;
  return panel;
}

/**
 * Builds the row of tall glazed bays across the south (entry) face.
 *
 * Bays spread evenly along the width; bays that would collide with the
 * entrance door are omitted. Geometry is shared across all bays
 * (repeated sub-parts). Coordinates are body-local.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent), used to place the bays on the
 *   south face.
 * @param height - Body height, used to convert above-ground bay
 *   coordinates into body-local ones.
 * @param bayCount - Number of bays to spread across the face.
 * @returns A THREE.Group named "recreation-glazing" containing the bays.
 */
export function createGlazingBays(
  width: number,
  depth: number,
  height: number,
  bayCount: number
): THREE.Group {
  const bays = new THREE.Group();
  bays.name = "recreation-glazing";

  const groundY = -height / 2;
  const bayHeight = height - BAY_BASE_ABOVE_GROUND - BAY_HEADROOM;
  const bayGeometry = new THREE.BoxGeometry(BAY_WIDTH, bayHeight, BAY_INSET);
  const doorClearance = DOOR_WIDTH / 2 + BAY_WIDTH / 2 + 0.3;

  const count = Math.max(1, bayCount);
  const spacing = width / count;
  for (let i = 0; i < count; i++) {
    const x = (i + 0.5) * spacing - width / 2;
    if (Math.abs(x) < doorClearance) {
      continue;
    }
    const bay = new THREE.Mesh(bayGeometry, windowMaterial);
    bay.name = `recreation-glazing-bay-${i}`;
    bay.position.set(
      x,
      groundY + BAY_BASE_ABOVE_GROUND + bayHeight / 2,
      depth / 2 + BAY_INSET / 2
    );
    bay.castShadow = false;
    bay.receiveShadow = false;
    bays.add(bay);
  }

  return bays;
}

/**
 * Builds the row of veranda posts standing under the south eave.
 *
 * Posts are evenly spread along the width, just outside the south wall
 * and on the entrance platform, and reach up to just below the roof
 * underside. Posts that would stand in the doorway are omitted (the same
 * door clearance the glazed bays apply), so the entrance stays clear.
 * Geometry is shared across all posts (repeated sub-parts).
 * Coordinates are body-local.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent), used to place the post line.
 * @param height - Body height, used to convert the above-ground post
 *   height into body-local coordinates.
 * @param postCount - Number of posts to spread across the line.
 * @returns A THREE.Group named "recreation-veranda" containing the posts.
 */
export function createVerandaPosts(
  width: number,
  depth: number,
  height: number,
  postCount: number
): THREE.Group {
  const veranda = new THREE.Group();
  veranda.name = "recreation-veranda";

  const groundY = -height / 2;
  const postHeight = height - POST_TOP_INSET;
  const postGeometry = new THREE.BoxGeometry(
    POST_WIDTH,
    postHeight,
    POST_WIDTH
  );

  const count = Math.max(1, postCount);
  const span = width - 2 * POST_END_INSET;
  const step = count > 1 ? span / (count - 1) : 0;
  const postZ = depth / 2 + POST_LINE_OFFSET;

  for (let i = 0; i < count; i++) {
    const x = -span / 2 + i * step;
    if (Math.abs(x) < POST_DOOR_CLEARANCE) {
      continue;
    }
    const post = new THREE.Mesh(postGeometry, trunkMaterial);
    post.name = `recreation-veranda-post-${i}`;
    post.position.set(x, groundY + postHeight / 2, postZ);
    post.castShadow = true;
    post.receiveShadow = true;
    veranda.add(post);
  }

  return veranda;
}
