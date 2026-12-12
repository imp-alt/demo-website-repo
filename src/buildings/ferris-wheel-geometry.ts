import * as THREE from "three";
import type { FerrisWheel } from "./ferris-wheel-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  windowMaterial,
  signMaterial,
  roadMaterial,
} from "../render/materials.js";

/** Radius of the wheel rim, in world units. */
export const WHEEL_RADIUS = 5;

/** Height of the axle hub above the ground plane. */
export const HUB_HEIGHT = 6.2;

/** Gondolas hung on the rim when the mesh is first built. */
export const DEFAULT_GONDOLA_COUNT = 10;

/** Thickness of the entrance apron pad. */
export const PAD_THICKNESS = 0.16;

/** Half-span of the support feet away from the hub line, along X. */
const SUPPORT_SPREAD = 2.4;

/** Z offset of each support frame from the wheel plane. */
const SUPPORT_OFFSET_Z = 1.3;

/** Gondola cabin size; cabins hang just under their rim attachment. */
const GONDOLA_WIDTH = 0.85;
const GONDOLA_HEIGHT = 0.7;
const GONDOLA_HANG = 0.55;

/** Cabin colours cycle across the palette accents so the rim reads festive. */
const GONDOLA_MATERIALS: readonly THREE.MeshStandardMaterial[] = [
  signMaterial,
  roofMaterial,
  windowMaterial,
];

/** Shared spoke-bar geometry: one upload for every bar of every wheel. */
const SPOKE_BAR_GEOMETRY = new THREE.BoxGeometry(
  0.12,
  2 * WHEEL_RADIUS - 0.3,
  0.12
);

/** Shared gondola-cabin geometry. */
const GONDOLA_GEOMETRY = new THREE.BoxGeometry(
  GONDOLA_WIDTH,
  GONDOLA_HEIGHT,
  GONDOLA_WIDTH
);

/**
 * Creates the low-poly ferris-wheel mesh for a FerrisWheel entity.
 *
 * The landmark reads as a fairground ride at street level:
 * - An asphalt entrance apron carrying the whole footprint.
 * - Two wood A-frame supports straddling the wheel plane, meeting at the
 *   axle hub.
 * - A warm sign-coloured rim with crossing spokes and coloured cabins
 *   hanging under it.
 * - A ticket booth with its own door and sign on the south-east corner,
 *   marking the entrance face.
 *
 * Coordinates are group-local with the footprint centre at the origin and
 * the ground at y = 0; the group is positioned at `wheel.position`.
 * Repeated sub-parts share module-level geometries, following
 * `src/render/geometry-conventions.ts`.
 *
 * @param wheel - The FerrisWheel entity to generate a mesh for.
 * @returns A THREE.Group containing the wheel geometry.
 */
export function createFerrisWheelMesh(wheel: FerrisWheel): THREE.Group {
  const group = new THREE.Group();
  group.name = `ferris-wheel-${wheel.id}`;

  const { width, depth } = wheel.dimensions;

  // Entrance apron.
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(width, PAD_THICKNESS, depth),
    roadMaterial
  );
  pad.name = "ferris-wheel-pad";
  pad.position.set(0, PAD_THICKNESS / 2, 0);
  pad.receiveShadow = true;
  group.add(pad);

  // A-frame supports on both sides of the wheel plane.
  const legLength = Math.hypot(SUPPORT_SPREAD, HUB_HEIGHT);
  const legTilt = Math.atan2(SUPPORT_SPREAD, HUB_HEIGHT);
  const legGeometry = new THREE.BoxGeometry(0.35, legLength, 0.35);
  for (const zSide of [1, -1] as const) {
    for (const xSide of [1, -1] as const) {
      const leg = new THREE.Mesh(legGeometry, trunkMaterial);
      leg.name = `ferris-wheel-support-${zSide === 1 ? "s" : "n"}${
        xSide === 1 ? "e" : "w"
      }`;
      leg.position.set(
        (xSide * SUPPORT_SPREAD) / 2,
        PAD_THICKNESS + HUB_HEIGHT / 2,
        zSide * SUPPORT_OFFSET_Z
      );
      // Tilt the foot outward: the +X leg leans its top toward -X.
      leg.rotation.z = xSide * legTilt;
      leg.castShadow = true;
      group.add(leg);
    }
  }

  // Axle hub along Z through the wheel plane.
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 2 * SUPPORT_OFFSET_Z + 0.6, 10),
    trunkMaterial
  );
  hub.name = "ferris-wheel-hub";
  hub.position.set(0, PAD_THICKNESS + HUB_HEIGHT, 0);
  hub.rotation.x = Math.PI / 2;
  hub.castShadow = true;
  group.add(hub);

  // Rim and crossing spokes, centred on the hub.
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(WHEEL_RADIUS, 0.16, 8, 28),
    signMaterial
  );
  rim.name = "ferris-wheel-rim";
  rim.position.set(0, PAD_THICKNESS + HUB_HEIGHT, 0);
  rim.castShadow = true;
  group.add(rim);

  for (let k = 0; k < 4; k++) {
    const bar = new THREE.Mesh(SPOKE_BAR_GEOMETRY, trunkMaterial);
    bar.name = `ferris-wheel-spoke-${k}`;
    bar.position.copy(rim.position);
    bar.rotation.z = (k * Math.PI) / 4;
    group.add(bar);
  }

  group.add(createGondolaRing(DEFAULT_GONDOLA_COUNT));

  // Ticket booth on the south-east corner marking the entrance.
  group.add(createBooth(depth));

  group.position.set(wheel.position.x, wheel.position.y, wheel.position.z);
  return group;
}

/**
 * Builds the ring of cabins hung under the rim, starting at the top and
 * walking clockwise. Cabins cycle through the accent materials. Exposed so
 * seeded variation can rebuild the ring with a different cabin count.
 *
 * @param count - Number of cabins around the rim.
 * @returns A THREE.Group named "ferris-wheel-gondolas".
 */
export function createGondolaRing(count: number): THREE.Group {
  const ring = new THREE.Group();
  ring.name = "ferris-wheel-gondolas";

  const total = Math.max(1, count);
  for (let i = 0; i < total; i++) {
    const angle = (i * 2 * Math.PI) / total;
    const cabin = new THREE.Mesh(
      GONDOLA_GEOMETRY,
      GONDOLA_MATERIALS[i % GONDOLA_MATERIALS.length]
    );
    cabin.name = `ferris-wheel-gondola-${i}`;
    cabin.position.set(
      WHEEL_RADIUS * Math.sin(angle),
      PAD_THICKNESS +
        HUB_HEIGHT +
        WHEEL_RADIUS * Math.cos(angle) -
        GONDOLA_HANG,
      0
    );
    cabin.castShadow = true;
    ring.add(cabin);
  }

  return ring;
}

/**
 * Builds the entrance ticket booth: a cream cabinet with a terracotta roof
 * slab, a wood door facing south, and a warm sign plate above it. Origin at
 * the footprint centre, seated on the apron pad.
 */
function createBooth(depth: number): THREE.Group {
  const booth = new THREE.Group();
  booth.name = "ferris-wheel-booth";

  const centerX = 4.2;
  const centerZ = depth / 2 - 1.6;

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 2.8, 2.2),
    buildingMaterial
  );
  body.name = "ferris-wheel-booth-body";
  body.position.set(centerX, PAD_THICKNESS + 1.4, centerZ);
  body.castShadow = true;
  body.receiveShadow = true;
  booth.add(body);

  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(2.9, 0.18, 2.5),
    roofMaterial
  );
  roof.name = "ferris-wheel-booth-roof";
  roof.position.set(centerX, PAD_THICKNESS + 2.89, centerZ);
  roof.castShadow = true;
  booth.add(roof);

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(1.0, 2.0, 0.1),
    trunkMaterial
  );
  door.name = "ferris-wheel-booth-door";
  door.position.set(centerX, PAD_THICKNESS + 1.0, centerZ + 1.15);
  booth.add(door);

  const sign = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 0.4, 0.08),
    signMaterial
  );
  sign.name = "ferris-wheel-booth-sign";
  sign.position.set(centerX, PAD_THICKNESS + 2.35, centerZ + 1.16);
  booth.add(sign);

  return booth;
}
