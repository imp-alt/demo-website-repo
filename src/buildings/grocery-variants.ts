import * as THREE from "three";
import {
  BUILDING_ROOF,
  VEGETATION_FOLIAGE,
  ACCENT_SIGN,
} from "../render/palette.js";
import type { DistrictKind } from "../world/districts/types.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import {
  createBladeSign,
  createProduceStand,
  warmSignClone,
} from "./variants/accessories.js";

/** Awning colors the seed picks from (palette tokens). */
const AWNING_COLORS = [BUILDING_ROOF, VEGETATION_FOLIAGE, ACCENT_SIGN];

/**
 * Deterministically varies a grocery store mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.85–1.15) so grocery stores aren't all the
 *   same size.
 * - Awning color from the warm palette (terracotta, green, or yellow).
 * - Signage width so signs aren't uniform.
 *
 * A secondary stream (see `src/buildings/variants`) adds a projecting
 * blade sign — mounted more often in commercial districts — and an
 * occasionally wheeled-out produce stand under the awning.
 *
 * The function mutates the group in place and returns it for chaining.
 *
 * @param mesh - The grocery store group to vary.
 * @param seed - The seed value for deterministic variation.
 * @param districtKind - The owning district's kind, when known; commercial
 *   neighbourhoods carry the blade sign more often.
 */
export function varyGrocery(
  mesh: THREE.Group,
  seed: number,
  districtKind?: DistrictKind
): THREE.Group {
  const h = hashSeed(seed);

  // Body scale: vary width and depth between 0.85 and 1.15. Facade
  // attachments are children of the walls mesh, so they follow the scale.
  const walls = mesh.getObjectByName("grocery-walls");
  if (
    walls instanceof THREE.Mesh &&
    walls.geometry instanceof THREE.BoxGeometry
  ) {
    const scaleX = 0.85 + ((h >> 8) % 31) / 100;
    const scaleZ = 0.85 + ((h >> 12) % 31) / 100;
    walls.scale.set(scaleX, 1.0, scaleZ);
  }

  // Awning color: clone the shared roof material before recoloring so the
  // change stays on this grocery store (createGroceryMesh assigns the
  // shared material; the clone is what makes per-instance color safe).
  const awning = mesh.getObjectByName("grocery-awning");
  if (awning instanceof THREE.Mesh) {
    const base = awning.material;
    if (base instanceof THREE.MeshStandardMaterial) {
      const varied = base.clone();
      varied.color.setHex(AWNING_COLORS[h % AWNING_COLORS.length]);
      awning.material = varied;
    }
  }

  // Signage: vary the sign panel width so signs aren't uniform.
  const sign = mesh.getObjectByName("grocery-sign");
  if (sign) {
    sign.scale.x = 0.7 + ((h >> 20) % 50) / 100; // 0.7 to 1.19.
  }

  // Accent pass: blade sign and produce stand derive from a secondary
  // stream so they never collide with the bits above. Remove-then-rebuild
  // keeps repeated variation stable.
  const accent = stream(seed, 4);
  removeByPrefix(mesh, "grocery-blade");
  removeByPrefix(mesh, "grocery-stand");
  const wallsNode = mesh.getObjectByName("grocery-walls");
  if (
    wallsNode instanceof THREE.Mesh &&
    wallsNode.geometry instanceof THREE.BoxGeometry
  ) {
    const { width, depth, height } = wallsNode.geometry.parameters;

    const busy = districtKind === "commercial";
    if ((accent & 3) < (busy ? 2 : 1)) {
      const onEast = (accent >>> 2) & 1;
      const blade = createBladeSign(
        "grocery-blade",
        warmSignClone(((accent >>> 4) % 9) / 100)
      );
      blade.position.set(
        (onEast ? 1 : -1) * (width / 2),
        height / 2 - 0.7,
        depth * (((accent >>> 6) % 5) / 10 - 0.2)
      );
      blade.rotation.y = onEast ? Math.PI / 2 : -Math.PI / 2;
      // Seated on the walls mesh so the body scale carries the sign along.
      wallsNode.add(blade);
    }

    // Produce stand: parked left of the entry under the awning, its
    // crates stacked with greens and ripe accent-coloured fruit.
    if ((accent >>> 8) & 1) {
      const stand = createProduceStand("grocery-stand");
      stand.position.set(-width * 0.32, -height / 2, depth / 2 + 0.9);
      wallsNode.add(stand);
    }
  }

  return mesh;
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
