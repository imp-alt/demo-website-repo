import * as THREE from "three";
import type { TransitFacility } from "./transit-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  signMaterial,
} from "../render/materials.js";

/** Height of the raised platform slab the shelter sits on. */
export const PLATFORM_HEIGHT = 0.35;

/** Height of one shelter post from the platform to the canopy. */
export const POST_HEIGHT = 2.4;

/** Thickness of the canopy slab above the posts. */
export const CANOPY_THICKNESS = 0.3;

/** How far the canopy overhangs the platform on every side. */
export const CANOPY_OVERHANG = 0.4;

/** Height of the low back panel on the north face. */
export const BACK_PANEL_HEIGHT = 1.3;

/** Width of a bench block under the canopy. */
export const BENCH_WIDTH = 2.6;

/** Height of a bench block under the canopy. */
export const BENCH_HEIGHT = 0.45;

/** Depth of a bench block under the canopy. */
export const BENCH_DEPTH = 0.8;

/**
 * Creates a low-poly public transport facility (bus stop/station) mesh
 * from a TransitFacility entity.
 *
 * The facility has an open-shelter transit silhouette, distinct from
 * the enclosed civic bodies of the other buildings:
 * - A low platform slab (concrete-look) the shelter sits on.
 * - A flat canopy slab on posts with a slight overhang on all sides,
 *   reading as a bus shelter rather than a tall enclosed body.
 * - A low back panel on the north face in the warm building cream.
 * - A route signage band (route-marker strip) under the south canopy
 *   edge facing the entry.
 * - Bench blocks under the canopy.
 * - A stop pole with a small sign plate beside the south entry point.
 *
 * Dimensions are derived from `facility.dimensions`. The group is
 * positioned at `facility.position` so it sits correctly in the world.
 *
 * Everything except the stop pole lives in a group named
 * "transit-body" so procedural variation can rebuild the posts, benches,
 * and signage without touching the platform or the stop pole.
 *
 * @param facility - The TransitFacility entity to generate a mesh for.
 * @returns A THREE.Group containing the facility geometry.
 */
export function createTransitFacilityMesh(
  facility: TransitFacility
): THREE.Group {
  const group = new THREE.Group();
  group.name = `transit-${facility.id}`;

  const { width, depth } = facility.dimensions;

  // Body container: platform and shelter parts so variation can find
  // and rebuild them as a unit.
  const body = new THREE.Group();
  body.name = "transit-body";
  group.add(body);

  // Platform: a low slab on the ground with the shelter on top of it.
  const platformGeometry = new THREE.BoxGeometry(width, PLATFORM_HEIGHT, depth);
  const platform = new THREE.Mesh(platformGeometry, trunkMaterial);
  platform.name = "transit-platform";
  platform.position.set(0, PLATFORM_HEIGHT / 2, 0);
  platform.castShadow = true;
  platform.receiveShadow = true;
  body.add(platform);

  // Canopy: flat slab with an overhang, carried by the posts below.
  const canopyGeometry = new THREE.BoxGeometry(
    width + CANOPY_OVERHANG * 2,
    CANOPY_THICKNESS,
    depth + CANOPY_OVERHANG * 2
  );
  const canopy = new THREE.Mesh(canopyGeometry, roofMaterial);
  canopy.name = "transit-canopy";
  canopy.position.set(
    0,
    PLATFORM_HEIGHT + POST_HEIGHT + CANOPY_THICKNESS / 2,
    0
  );
  canopy.castShadow = true;
  canopy.receiveShadow = true;
  body.add(canopy);

  // Back panel: a low wall on the north (-Z) face, leaving the south
  // face open toward the entry point.
  const backGeometry = new THREE.BoxGeometry(
    width - 1,
    BACK_PANEL_HEIGHT,
    0.18
  );
  const back = new THREE.Mesh(backGeometry, buildingMaterial);
  back.name = "transit-back";
  back.position.set(
    0,
    PLATFORM_HEIGHT + BACK_PANEL_HEIGHT / 2,
    -depth / 2 + 0.2
  );
  back.castShadow = true;
  back.receiveShadow = true;
  body.add(back);

  // Posts: two corner posts on the north edge carry the back panel and
  // the canopy; south-edge posts are named separately so variation can
  // rebuild them at its own spacing.
  const postX = width / 2 - 0.5;
  body.add(createTransitPost(-postX, -depth / 2 + 0.5, "transit-post-north-0"));
  body.add(createTransitPost(postX, -depth / 2 + 0.5, "transit-post-north-1"));
  body.add(createTransitPost(-postX, depth / 2 - 0.5, "transit-post-south-0"));
  body.add(createTransitPost(postX, depth / 2 - 0.5, "transit-post-south-1"));

  // Signage band: the route-marker strip under the south canopy edge,
  // facing the entry point. The band is pulled in beneath the canopy and
  // its top embeds into the canopy slab underside so it reads as a fixed
  // part of the shelter rather than floating below the canopy edge.
  const signGeometry = new THREE.BoxGeometry(width * 0.6, 0.65, 0.14);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "transit-sign";
  sign.position.set(
    0,
    PLATFORM_HEIGHT + POST_HEIGHT - 0.175,
    depth / 2 + CANOPY_OVERHANG - 0.2
  );
  sign.castShadow = true;
  sign.receiveShadow = true;
  body.add(sign);

  // Benches: two blocks under the canopy toward the back panel.
  body.add(createTransitBench(-width / 5, -0.4, "transit-bench-0"));
  body.add(createTransitBench(width / 5, -0.4, "transit-bench-1"));

  // Stop pole: a slim pole with a small sign plate just outside the
  // south-east footprint corner, beside the entry point.
  const stop = createTransitStopSign("transit-stop");
  stop.position.set(width / 2 + 0.7, 0, depth / 2 + 0.8);
  group.add(stop);

  // Position the entire group at the facility's world position.
  group.position.set(
    facility.position.x,
    facility.position.y,
    facility.position.z
  );

  return group;
}

/**
 * Creates one shelter post for a transit facility.
 *
 * The post is a low-poly box in the trunk brown standing on the
 * platform (base at `PLATFORM_HEIGHT`) and reaching the canopy.
 *
 * @param x - Body-local X offset from the body center.
 * @param z - Body-local Z offset from the body center.
 * @param name - Object name used to find the post during variation.
 * @returns A mesh named `name`.
 */
export function createTransitPost(
  x: number,
  z: number,
  name: string
): THREE.Mesh {
  const postGeometry = new THREE.BoxGeometry(0.22, POST_HEIGHT, 0.22);
  const post = new THREE.Mesh(postGeometry, trunkMaterial);
  post.name = name;
  post.position.set(x, PLATFORM_HEIGHT + POST_HEIGHT / 2, z);
  post.castShadow = true;
  post.receiveShadow = true;
  return post;
}

/**
 * Creates one bench block for a transit facility.
 *
 * The bench is a low wide box in the trunk brown sitting on the
 * platform under the canopy.
 *
 * @param x - Body-local X offset from the body center.
 * @param z - Body-local Z offset from the body center.
 * @param name - Object name used to find the bench during variation.
 * @returns A mesh named `name`.
 */
export function createTransitBench(
  x: number,
  z: number,
  name: string
): THREE.Mesh {
  const benchGeometry = new THREE.BoxGeometry(
    BENCH_WIDTH,
    BENCH_HEIGHT,
    BENCH_DEPTH
  );
  const bench = new THREE.Mesh(benchGeometry, trunkMaterial);
  bench.name = name;
  bench.position.set(x, PLATFORM_HEIGHT + BENCH_HEIGHT / 2, z);
  bench.castShadow = true;
  bench.receiveShadow = true;
  return bench;
}

/**
 * Creates the stop pole for a transit facility.
 *
 * The pole is a slim tapered cylinder in the trunk brown with a small
 * sign plate on top in the signage yellow, reading as a bus-stop marker
 * beside the entry point.
 *
 * @param name - Object name used to find the pole during variation.
 * @returns A group named `name`.
 */
export function createTransitStopSign(name: string): THREE.Group {
  const stop = new THREE.Group();
  stop.name = name;

  const poleGeometry = new THREE.CylinderGeometry(0.07, 0.09, 2.2, 6);
  const pole = new THREE.Mesh(poleGeometry, trunkMaterial);
  pole.name = `${name}-pole`;
  pole.position.set(0, 1.1, 0);
  pole.castShadow = true;
  pole.receiveShadow = true;
  stop.add(pole);

  const plateGeometry = new THREE.BoxGeometry(0.6, 0.5, 0.1);
  const plate = new THREE.Mesh(plateGeometry, signMaterial);
  plate.name = `${name}-plate`;
  plate.position.set(0, 2.35, 0);
  plate.castShadow = true;
  plate.receiveShadow = true;
  stop.add(plate);

  return stop;
}
