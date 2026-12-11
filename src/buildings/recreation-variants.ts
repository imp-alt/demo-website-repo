import * as THREE from "three";
import {
  createRecreationRoof,
  createGlazingBays,
  createVerandaPosts,
  ROOF_RISE,
} from "./recreation-geometry.js";
import { ACCENT_SIGN } from "../render/palette.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import { createFloodlight } from "./variants/accessories.js";

/**
 * Deterministically varies a recreational facility mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.85–1.2) so facilities aren't all the same
 *   size; facade attachments are children of the body, so they follow.
 * - Roof pitch (ridge rise) within the low-pitched range.
 * - Veranda post count and glazed bay count along the south face.
 * - Signage hue shift within the warm range, with the shared sign
 *   material cloned before recoloring.
 *
 * A secondary stream (see `src/buildings/variants`) raises floodlight
 * poles beside the south veranda corners so evening play reads even
 * before the sun goes down.
 *
 * The function mutates the group in place and returns it for chaining.
 * The entity's `dimensions` describe the base mesh; after variation the
 * seed is the visual source of truth (same trade-off as varySchool).
 *
 * @param mesh - The facility group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyRecreationFacility(
  mesh: THREE.Group,
  seed: number
): THREE.Group {
  const h = hashSeed(seed);

  // The body carries the base dimensions; geometry parameters are
  // unaffected by the scale applied below, so re-varying stays stable.
  const body = mesh.getObjectByName("recreation-body");
  if (
    !(body instanceof THREE.Mesh) ||
    !(body.geometry instanceof THREE.BoxGeometry)
  ) {
    return mesh;
  }
  const { width, depth, height } = body.geometry.parameters;
  const wallTopY = height / 2;

  // Body scale: vary width and depth between 0.85 and 1.2.
  const scaleX = 0.85 + ((h >>> 8) % 36) / 100;
  const scaleZ = 0.85 + ((h >>> 12) % 36) / 100;
  body.scale.set(scaleX, 1.0, scaleZ);

  // Roof pitch: rebuild the roof with a seed-derived ridge rise.
  const rise = ROOF_RISE * (0.75 + ((h >>> 16) % 51) / 100); // 0.75x–1.25x.
  swapChild(
    body,
    "recreation-roof",
    createRecreationRoof(width, depth, wallTopY, rise)
  );

  // Veranda post count: 4 to 9 posts along the south eave.
  const postCount = 4 + ((h >>> 20) % 6);
  swapChild(
    body,
    "recreation-veranda",
    createVerandaPosts(width, depth, height, postCount)
  );

  // Glazed bay count: 4 to 9 bays across the south face.
  const bayCount = 4 + ((h >>> 24) % 6);
  swapChild(
    body,
    "recreation-glazing",
    createGlazingBays(width, depth, height, bayCount)
  );

  // Signage: shift hue within the warm range. The shared sign material
  // is cloned before recoloring so one facility's color never leaks to
  // another building.
  const sign = body.getObjectByName("recreation-sign");
  if (
    sign instanceof THREE.Mesh &&
    sign.material instanceof THREE.MeshStandardMaterial
  ) {
    const varied = sign.material.clone();
    const baseHue = new THREE.Color(ACCENT_SIGN).getHSL({ h: 0, s: 0, l: 0 }).h;
    const hueShift = ((h >>> 28) % 10) / 100; // 0.00 to 0.09
    varied.color.setHSL((baseHue + hueShift) % 1.0, 0.85, 0.6);
    sign.material = varied;
  }

  // Accent pass: floodlight poles derive from a secondary stream. Both
  // corners raise one when the seed's first bit is set, the east corner
  // alone when only the second is. Remove-then-rebuild keeps repeated
  // variation stable.
  const accent = stream(seed, 10);
  removeByPrefix(mesh, "recreation-light");
  const bothPoles = (accent & 1) === 1;
  const singlePole = !bothPoles && ((accent >>> 1) & 1) === 1;
  if (bothPoles || singlePole) {
    const poleX = (width * scaleX) / 2 + 0.9;
    const poleZ = (depth * scaleZ) / 2 + 0.5;
    if (bothPoles) {
      const west = createFloodlight("recreation-light-0");
      west.position.set(-poleX, 0, poleZ);
      mesh.add(west);
    }
    const east = createFloodlight(
      bothPoles ? "recreation-light-1" : "recreation-light-0"
    );
    east.position.set(poleX, 0, poleZ);
    mesh.add(east);
  }

  return mesh;
}

/**
 * Replaces the named child of `parent` with `replacement`, if a child
 * with that name exists.
 */
function swapChild(
  parent: THREE.Object3D,
  name: string,
  replacement: THREE.Object3D
): void {
  const existing = parent.getObjectByName(name);
  if (existing) {
    parent.remove(existing);
  }
  parent.add(replacement);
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
