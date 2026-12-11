import * as THREE from "three";
import { createTowerCap } from "./school-geometry.js";
import { ACCENT_SIGN } from "../render/palette.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import { BANNER_COLORS, createFlagpole } from "./variants/accessories.js";

/**
 * Deterministically varies a school mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.85–1.2) so schools aren't all the same
 *   size; facade attachments are children of the body, so they follow.
 * - Tower cap style: pyramid or flat cornice.
 * - Signage: hue shift within the warm range, with the shared sign
 *   material cloned before recoloring.
 *
 * A secondary stream (see `src/buildings/variants`) sometimes raises a
 * flagpole by the south-east corner, its banner colour seeded like the
 * rest of the scene.
 *
 * The function mutates the group in place and returns it for chaining.
 * The school entity's `dimensions` describe the base mesh; after
 * variation the seed is the visual source of truth (same trade-off as
 * varyFactory).
 *
 * @param mesh - The school group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varySchool(mesh: THREE.Group, seed: number): THREE.Group {
  const h = hashSeed(seed);

  // The body carries the base dimensions; geometry parameters are
  // unaffected by the scale applied below, so re-varying stays stable.
  const body = mesh.getObjectByName("school-body");
  if (
    !(body instanceof THREE.Mesh) ||
    !(body.geometry instanceof THREE.BoxGeometry)
  ) {
    return mesh;
  }

  // Body scale: vary width and depth between 0.85 and 1.2.
  const scaleX = 0.85 + ((h >>> 8) % 36) / 100;
  const scaleZ = 0.85 + ((h >>> 12) % 36) / 100;
  body.scale.set(scaleX, 1.0, scaleZ);

  // Tower cap: swap the pyramid for a flat cornice when the seed
  // selects it. Both caps are named "school-tower-cap", so the swap is a
  // remove-and-replace inside the tower group.
  const tower = body.getObjectByName("school-tower");
  const oldCap = tower?.getObjectByName("school-tower-cap");
  if (tower && oldCap) {
    const flat = ((h >>> 16) & 1) === 1;
    tower.remove(oldCap);
    tower.add(createTowerCap(flat));
  }

  // Signage: shift hue within the warm range. The shared sign material
  // is cloned before recoloring so one school's color never leaks to
  // another building.
  const sign = body.getObjectByName("school-sign");
  if (
    sign instanceof THREE.Mesh &&
    sign.material instanceof THREE.MeshStandardMaterial
  ) {
    const varied = sign.material.clone();
    const baseHue = new THREE.Color(ACCENT_SIGN).getHSL({
      h: 0,
      s: 0,
      l: 0,
    }).h;
    const hueShift = ((h >>> 20) % 10) / 100; // 0.00 to 0.09
    varied.color.setHSL((baseHue + hueShift) % 1.0, 0.85, 0.6);
    sign.material = varied;
  }

  // Accent pass: a corner flagpole derives from a secondary stream.
  // Remove-then-rebuild keeps repeated variation stable.
  const accent = stream(seed, 8);
  removeByPrefix(mesh, "school-flag");
  if ((accent & 1) === 1) {
    const { width, depth } = body.geometry.parameters;
    const pole = createFlagpole(
      "school-flag",
      BANNER_COLORS[(accent >>> 4) % BANNER_COLORS.length]
    );
    // Group-local coordinates: ground level beside the scaled footprint.
    pole.position.set(
      (width * scaleX) / 2 + 1.1,
      0,
      (depth * scaleZ) / 2 - 0.4
    );
    mesh.add(pole);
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
