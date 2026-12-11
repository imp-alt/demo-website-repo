import * as THREE from "three";
import {
  BUILDING_ROOF,
  VEGETATION_FOLIAGE,
  ACCENT_SIGN,
} from "../render/palette.js";
import {
  trunkMaterial,
  signMaterial,
  vegetationMaterial,
  roofMaterial,
} from "../render/materials.js";
import type { DistrictKind } from "../world/districts/types.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import { createBladeSign, warmSignClone } from "./variants/accessories.js";

/** Awning colors the seed picks from (palette tokens). */
const AWNING_COLORS = [BUILDING_ROOF, VEGETATION_FOLIAGE, ACCENT_SIGN];

/** Umbrella canopy materials the seed picks from (shared, never mutated). */
const CANOPY_MATERIALS = [signMaterial, vegetationMaterial, roofMaterial];

/**
 * Deterministically varies a restaurant mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.85–1.15) so restaurants aren't all the same size.
 * - Awning color from the warm palette (terracotta, green, or yellow).
 * - Outdoor seating (a table with an umbrella, sometimes a second table)
 *   on the east side of the building.
 * - Signage width so signs aren't uniform.
 *
 * A secondary stream (see `src/buildings/variants`) adds a projecting
 * blade sign on a side wall, mounted more often in commercial districts.
 *
 * The function mutates the group in place and returns it for chaining.
 *
 * @param mesh - The restaurant group to vary.
 * @param seed - The seed value for deterministic variation.
 * @param districtKind - The owning district's kind, when known; commercial
 *   neighbourhoods carry the blade sign more often.
 */
export function varyRestaurant(
  mesh: THREE.Group,
  seed: number,
  districtKind?: DistrictKind
): THREE.Group {
  const h = hashSeed(seed);

  // Body scale: vary width and depth between 0.85 and 1.15. Facade
  // attachments are children of the walls mesh, so they follow the scale.
  const walls = mesh.getObjectByName("restaurant-walls");
  let seatBaseX = 5.4; // Fallback: half of the standard 8-unit width + margin.
  if (
    walls instanceof THREE.Mesh &&
    walls.geometry instanceof THREE.BoxGeometry
  ) {
    const { width } = walls.geometry.parameters;
    const scaleX = 0.85 + ((h >> 8) % 31) / 100;
    const scaleZ = 0.85 + ((h >> 12) % 31) / 100;
    walls.scale.set(scaleX, 1.0, scaleZ);
    seatBaseX = (width * scaleX) / 2 + 1.4;
  }

  // Awning color: clone the shared roof material before recoloring so the
  // change stays on this restaurant (createRestaurantMesh assigns the
  // shared material; the clone is what makes per-instance color safe).
  const awning = mesh.getObjectByName("restaurant-awning");
  if (awning instanceof THREE.Mesh) {
    const base = awning.material;
    if (base instanceof THREE.MeshStandardMaterial) {
      const varied = base.clone();
      varied.color.setHex(AWNING_COLORS[h % AWNING_COLORS.length]);
      awning.material = varied;
    }
  }

  // Outdoor seating: a table with an umbrella when bit 16 is set, plus a
  // second table when bit 22 is set. Canopy color varies with bit 24.
  if ((h >> 16) & 1) {
    const canopyMaterial =
      CANOPY_MATERIALS[(h >> 24) % CANOPY_MATERIALS.length];
    addTable(mesh, seatBaseX, 1.0);
    addUmbrella(mesh, seatBaseX, 1.0, canopyMaterial);
    if ((h >> 22) & 1) {
      addTable(mesh, seatBaseX + 1.8, -1.5);
    }
  }

  // Signage: vary the sign panel width so signs aren't uniform.
  const sign = mesh.getObjectByName("restaurant-sign");
  if (sign) {
    sign.scale.x = 0.7 + ((h >> 20) % 50) / 100; // 0.7 to 1.19.
  }

  // Blade sign: a projecting panel on a side wall, hung high enough to
  // clear the awning and the patio umbrellas. Commercial districts mount
  // it two chances in three, elsewhere one.
  const accent = stream(seed, 3);
  removeByPrefix(mesh, "restaurant-blade");
  const busy = districtKind === "commercial";
  const wallsNode = mesh.getObjectByName("restaurant-walls");
  if (
    (accent & 3) < (busy ? 2 : 1) &&
    wallsNode instanceof THREE.Mesh &&
    wallsNode.geometry instanceof THREE.BoxGeometry
  ) {
    const { width, depth, height } = wallsNode.geometry.parameters;
    const onEast = (accent >>> 2) & 1;
    const blade = createBladeSign(
      "restaurant-blade",
      warmSignClone(((accent >>> 4) % 9) / 100)
    );
    blade.position.set(
      (onEast ? 1 : -1) * (width / 2),
      height / 2 - 0.8,
      depth * (((accent >>> 6) % 5) / 10 - 0.2)
    );
    blade.rotation.y = onEast ? Math.PI / 2 : -Math.PI / 2;
    // Seated on the walls mesh so the body scale carries the sign along.
    wallsNode.add(blade);
  }

  return mesh;
}

/** A low-poly cafe table: a wood pedestal and top. */
function addTable(mesh: THREE.Group, x: number, z: number): void {
  const pedestal = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.7, 0.16),
    trunkMaterial
  );
  pedestal.position.set(x, 0.35, z);
  pedestal.castShadow = true;
  mesh.add(pedestal);

  const top = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 0.08, 0.9),
    trunkMaterial
  );
  top.position.set(x, 0.74, z);
  top.castShadow = true;
  mesh.add(top);
}

/** A parasol over a table: a wood pole and a six-sided cone canopy. */
function addUmbrella(
  mesh: THREE.Group,
  x: number,
  z: number,
  canopyMaterial: THREE.Material
): void {
  const pole = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 1.8, 0.08),
    trunkMaterial
  );
  pole.position.set(x, 0.9, z);
  pole.castShadow = true;
  mesh.add(pole);

  const canopy = new THREE.Mesh(
    new THREE.ConeGeometry(1.0, 0.45, 6),
    canopyMaterial
  );
  canopy.position.set(x, 1.9, z);
  canopy.castShadow = true;
  mesh.add(canopy);
}

/**
 * Simple integer hash for deterministic seed-based variation.
 * Uses a variant of the FNV-1a algorithm adapted for 32-bit integers.
 */
function hashSeed(seed: number): number {
  let h = seed >>> 0;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = (h >> 16) ^ h;
  return h >>> 0;
}
