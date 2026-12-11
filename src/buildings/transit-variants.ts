import * as THREE from "three";
import { createTransitPost, createTransitBench } from "./transit-geometry.js";
import { ACCENT_SIGN } from "../render/palette.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import { createKiosk } from "./variants/accessories.js";

/**
 * Deterministically varies a transit facility mesh based on a seed.
 *
 * Uses the seed to derive:
 * - South-edge post count and spacing (2–4 posts evenly spread under
 *   the canopy), rebuilt from the seed.
 * - Canopy width scale (0.92–1.08) so shelters aren't all the same span.
 * - Bench count (1–3) under the canopy, rebuilt from the seed.
 * - Signage: hue shift within the warm range, or removal when the seed's
 *   sign bit selects absence.
 *
 * A secondary stream (see `src/buildings/variants`) tints the canopy
 * slab a few percent lighter or darker between shelters and sometimes
 * stands a poster kiosk beside the south-east entry.
 *
 * The function mutates the group in place and returns it for chaining.
 * The facility entity's `dimensions` describe the base mesh; after
 * variation the seed is the visual source of truth (same trade-off as
 * varyWasteFacility).
 *
 * @param mesh - The transit facility group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyTransitFacility(
  mesh: THREE.Group,
  seed: number
): THREE.Group {
  const h = hashSeed(seed);

  const body = mesh.getObjectByName("transit-body");
  if (!(body instanceof THREE.Group)) {
    return mesh;
  }

  const platform = body.getObjectByName("transit-platform");
  const platformParams =
    platform instanceof THREE.Mesh &&
    platform.geometry instanceof THREE.BoxGeometry
      ? platform.geometry.parameters
      : { width: 12, depth: 7 };
  const baseWidth = platformParams.width;
  const baseDepth = platformParams.depth;

  // Canopy: vary the span slightly so shelters aren't all the same.
  const canopy = body.getObjectByName("transit-canopy");
  if (canopy instanceof THREE.Mesh) {
    canopy.scale.x = 0.92 + ((h >>> 12) % 17) / 100;
  }

  // South posts: rebuild 2–4 posts evenly spaced under the canopy. The
  // north corner posts carry the back panel and stay as built.
  const southPostCount = 2 + ((h >>> 16) % 3);
  const stalePosts: THREE.Object3D[] = [];
  body.traverse((child) => {
    if (child.name.startsWith("transit-post-south")) {
      stalePosts.push(child);
    }
  });
  for (const post of stalePosts) {
    post.parent?.remove(post);
  }
  const postSpan = baseWidth - 1.0;
  for (let i = 0; i < southPostCount; i++) {
    const offset =
      southPostCount === 1
        ? 0
        : -postSpan / 2 + (i * postSpan) / (southPostCount - 1);
    body.add(
      createTransitPost(offset, baseDepth / 2 - 0.5, `transit-post-south-${i}`)
    );
  }

  // Benches: rebuild 1–3 bench blocks under the canopy, evenly spaced.
  const benchCount = 1 + ((h >>> 20) % 3);
  const staleBenches: THREE.Object3D[] = [];
  body.traverse((child) => {
    if (child.name.startsWith("transit-bench")) {
      staleBenches.push(child);
    }
  });
  for (const bench of staleBenches) {
    bench.parent?.remove(bench);
  }
  const benchSpan = baseWidth * 0.7;
  for (let i = 0; i < benchCount; i++) {
    const offset =
      benchCount === 1
        ? 0
        : -benchSpan / 2 + (i * benchSpan) / (benchCount - 1);
    body.add(createTransitBench(offset, -0.4, `transit-bench-${i}`));
  }

  // Signage: shift hue within the warm range, or remove the band
  // entirely. The shared sign material is cloned before recoloring so
  // one facility's color never leaks to another building.
  const sign = body.getObjectByName("transit-sign");
  if (sign instanceof THREE.Mesh) {
    if ((h >>> 24) % 4 === 0) {
      body.remove(sign);
    } else if (sign.material instanceof THREE.MeshStandardMaterial) {
      const varied = sign.material.clone();
      const baseHue = new THREE.Color(ACCENT_SIGN).getHSL({
        h: 0,
        s: 0,
        l: 0,
      }).h;
      const hueShift = ((h >>> 26) % 8) / 100; // 0.00 to 0.07
      varied.color.setHSL((baseHue + hueShift) % 1.0, 0.85, 0.6);
      sign.material = varied;
    }
  }

  // Accent pass: canopy tint and entry kiosk derive from a secondary
  // stream. Remove-then-rebuild keeps repeated variation stable.
  const accent = stream(seed, 12);
  removeByPrefix(body, "transit-kiosk");

  const canopyMaterial = canopy?.material;
  if (
    canopy instanceof THREE.Mesh &&
    canopyMaterial instanceof THREE.MeshStandardMaterial &&
    body.userData["transit-tinted"] !== true
  ) {
    // Tint of a few percent lightness within the terracotta family; the
    // userData flag keeps a second pass from compounding the shift.
    const varied = canopyMaterial.clone();
    const hsl = { h: 0, s: 0, l: 0 };
    varied.color.getHSL(hsl);
    varied.color.setHSL(
      hsl.h,
      hsl.s,
      Math.min(1, Math.max(0, hsl.l + (((accent >>> 4) % 7) - 3) * 0.01))
    );
    canopy.material = varied;
    body.userData["transit-tinted"] = true;
  }

  if ((accent >>> 1) & 1) {
    const kiosk = createKiosk("transit-kiosk");
    // Body-local coordinates: just past the stop pole by the entry.
    kiosk.position.set(baseWidth / 2 + 1.9, 0, baseDepth / 2 + 0.2);
    body.add(kiosk);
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
  h = ((h >> 16) ^ h) >>> 0;
  return h;
}
