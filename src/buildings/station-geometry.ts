import * as THREE from "three";
import type { Station } from "./station.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  signMaterial,
  windowMaterial,
} from "../render/materials.js";

/** Height of the raised platform slab the canopy sits over. */
export const STATION_PLATFORM_HEIGHT = 0.5;

/** Height of one canopy post from the platform to the eave. */
export const STATION_POST_HEIGHT = 2.6;

/** Vertical rise of the gable ridge above the eave line. */
export const STATION_ROOF_RISE = 1.5;

/** How far the gable overhangs the platform on every side. */
export const STATION_ROOF_OVERHANG = 0.5;

/** Height of the ticket hall beside the platform. */
export const STATION_HALL_HEIGHT = 2.4;

/** Width of a bench block under the canopy. */
export const STATION_BENCH_WIDTH = 2.6;

/** Height of a bench block under the canopy. */
export const STATION_BENCH_HEIGHT = 0.45;

/** Depth of a bench block under the canopy. */
export const STATION_BENCH_DEPTH = 0.8;

/**
 * Creates a low-poly railway station mesh from a Station entity.
 *
 * The station carries a rail silhouette distinct from every other
 * building family:
 * - A low platform slab (the train deck) the canopy stands over.
 * - A gable canopy: two pitched slabs meeting at a ridge on four posts,
 *   reading as a train shed rather than a flat shelter or an enclosed body.
 * - A ticket hall with a window band at the west end of the platform.
 * - A yellow platform-edge safety strip along the south track side.
 * - Bench blocks under the canopy.
 * - A clock post with a round face beside the south entry point.
 *
 * Dimensions are derived from `station.dimensions`. The group is
 * positioned at `station.position` so it sits correctly in the world.
 *
 * Everything except the clock post lives in a group named "station-body"
 * so procedural variation can rebuild the benches, strip, and roof tints
 * without touching the platform or the clock.
 *
 * @param station - The Station entity to generate a mesh for.
 * @returns A THREE.Group containing the station geometry.
 */
export function createStationMesh(station: Station): THREE.Group {
  const group = new THREE.Group();
  group.name = `station-${station.id}`;

  const { width, depth } = station.dimensions;

  const body = new THREE.Group();
  body.name = "station-body";
  group.add(body);

  // Platform: a low slab on the ground with the canopy over it.
  const platform = new THREE.Mesh(
    new THREE.BoxGeometry(width, STATION_PLATFORM_HEIGHT, depth),
    trunkMaterial
  );
  platform.name = "station-platform";
  platform.position.set(0, STATION_PLATFORM_HEIGHT / 2, 0);
  platform.castShadow = true;
  platform.receiveShadow = true;
  body.add(platform);

  // Gable canopy: two pitched slabs meeting at the ridge, carried by four
  // corner posts. Each slab spans half the roof run; its inner end lifts to
  // the ridge height and its outer end drops to the eave line.
  const eaveY = STATION_PLATFORM_HEIGHT + STATION_POST_HEIGHT;
  const span = depth / 2 + STATION_ROOF_OVERHANG;
  const slope = Math.hypot(span, STATION_ROOF_RISE);
  const pitch = Math.atan2(STATION_ROOF_RISE, span);
  const roofWidth = width + STATION_ROOF_OVERHANG * 2;
  for (const side of [1, -1]) {
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(roofWidth, 0.22, slope),
      roofMaterial
    );
    slab.name = side === 1 ? "station-roof-south" : "station-roof-north";
    slab.rotation.x = pitch * side;
    slab.position.set(0, eaveY + STATION_ROOF_RISE / 2, (span / 2) * side);
    slab.castShadow = true;
    slab.receiveShadow = true;
    body.add(slab);
  }

  const postX = width / 2 - 0.5;
  const postZ = depth / 2 - 0.5;
  body.add(createStationPost(-postX, -postZ, "station-post-north-0"));
  body.add(createStationPost(postX, -postZ, "station-post-north-1"));
  body.add(createStationPost(-postX, postZ, "station-post-south-0"));
  body.add(createStationPost(postX, postZ, "station-post-south-1"));

  // Ticket hall: an enclosed block at the west end of the platform, kept
  // below the eave line so the gable covers it everywhere. Its south face
  // carries a window band toward the platform.
  const hallWidth = width * 0.34;
  const hallDepth = depth * 0.55;
  const hallX = -width / 2 + hallWidth / 2 + 0.6;
  const hallZ = -depth / 2 + hallDepth / 2 + 0.4;
  const hall = new THREE.Mesh(
    new THREE.BoxGeometry(hallWidth, STATION_HALL_HEIGHT, hallDepth),
    buildingMaterial
  );
  hall.name = "station-hall";
  hall.position.set(
    hallX,
    STATION_PLATFORM_HEIGHT + STATION_HALL_HEIGHT / 2,
    hallZ
  );
  hall.castShadow = true;
  hall.receiveShadow = true;
  body.add(hall);

  const windowBand = new THREE.Mesh(
    new THREE.BoxGeometry(hallWidth * 0.7, 0.8, 0.1),
    windowMaterial
  );
  windowBand.name = "station-hall-window";
  windowBand.position.set(
    hallX,
    STATION_PLATFORM_HEIGHT + STATION_HALL_HEIGHT * 0.62,
    hallZ + hallDepth / 2 + 0.05
  );
  windowBand.castShadow = false;
  windowBand.receiveShadow = true;
  body.add(windowBand);

  // Platform-edge safety strip: the yellow line along the south edge,
  // the side the tracks run on.
  const edgeStrip = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.96, 0.06, 0.35),
    signMaterial
  );
  edgeStrip.name = "station-edge-strip";
  edgeStrip.position.set(0, STATION_PLATFORM_HEIGHT + 0.03, depth / 2 - 0.35);
  edgeStrip.castShadow = false;
  edgeStrip.receiveShadow = true;
  body.add(edgeStrip);

  // Benches under the canopy toward the north posts.
  body.add(createStationBench(-width / 5, -0.4, "station-bench-0"));
  body.add(createStationBench(width / 5, -0.4, "station-bench-1"));

  // Clock post: a slim pole with a round face just outside the south-east
  // footprint corner, beside the entry point.
  const clock = createStationClock("station-clock");
  clock.position.set(width / 2 + 0.8, 0, depth / 2 + 0.9);
  group.add(clock);

  group.position.set(
    station.position.x,
    station.position.y,
    station.position.z
  );

  return group;
}

/**
 * Creates one canopy post for a station: a box in the trunk brown standing
 * on the platform and reaching the eave line.
 */
export function createStationPost(
  x: number,
  z: number,
  name: string
): THREE.Mesh {
  const post = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, STATION_POST_HEIGHT, 0.24),
    trunkMaterial
  );
  post.name = name;
  post.position.set(x, STATION_PLATFORM_HEIGHT + STATION_POST_HEIGHT / 2, z);
  post.castShadow = true;
  post.receiveShadow = true;
  return post;
}

/**
 * Creates one bench block for a station: a low wide box in the trunk brown
 * sitting on the platform under the canopy.
 */
export function createStationBench(
  x: number,
  z: number,
  name: string
): THREE.Mesh {
  const bench = new THREE.Mesh(
    new THREE.BoxGeometry(
      STATION_BENCH_WIDTH,
      STATION_BENCH_HEIGHT,
      STATION_BENCH_DEPTH
    ),
    trunkMaterial
  );
  bench.name = name;
  bench.position.set(x, STATION_PLATFORM_HEIGHT + STATION_BENCH_HEIGHT / 2, z);
  bench.castShadow = true;
  bench.receiveShadow = true;
  return bench;
}

/**
 * Creates the clock post for a station: a tapered pole in the trunk brown
 * with a round signage-yellow face on top, reading as a platform clock
 * beside the entry point.
 */
export function createStationClock(name: string): THREE.Group {
  const clock = new THREE.Group();
  clock.name = name;

  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.1, 3.1, 6),
    trunkMaterial
  );
  pole.name = `${name}-post`;
  pole.position.set(0, 1.55, 0);
  pole.castShadow = true;
  pole.receiveShadow = true;
  clock.add(pole);

  const face = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.45, 0.12, 12),
    signMaterial
  );
  face.name = `${name}-face`;
  // Lay the disc on its side so the face reads from the platform side.
  face.rotation.x = Math.PI / 2;
  face.position.set(0, 3.3, 0);
  face.castShadow = true;
  face.receiveShadow = true;
  clock.add(face);

  return clock;
}
