import * as THREE from "three";
import {
  ROOF_SLAB_THICKNESS,
  createMedicalEmblem,
} from "./medical-geometry.js";
import { ACCENT_MEDICAL } from "../render/palette.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import { createAcUnit } from "./variants/accessories.js";

/**
 * Deterministically varies a medical facility mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.85–1.2) so facilities aren't all the same
 *   size; facade attachments are children of the body, so they follow.
 * - Emblem placement: standing on the roof (default) or mounted flush
 *   on the north facade.
 * - Emblem color: hue shift within the red range, with the shared
 *   medical material cloned before recoloring.
 *
 * A secondary stream (see `src/buildings/variants`) seats one or two
 * rooftop mechanical units on the north half of the flat roof — clear of
 * the cross emblem — and shifts the facade tone slightly between
 * neighbouring facilities.
 *
 * The function mutates the group in place and returns it for chaining.
 * The entity's `dimensions` describe the base mesh; after variation
 * the seed is the visual source of truth (same trade-off as varySchool).
 *
 * @param mesh - The medical facility group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyMedical(mesh: THREE.Group, seed: number): THREE.Group {
  const h = hashSeed(seed);

  // The body carries the base dimensions; geometry parameters are
  // unaffected by the scale applied below, so re-varying stays stable.
  const body = mesh.getObjectByName("medical-body");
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

  // Emblem: swap the roof-standing cross for a facade-mounted one when
  // the seed selects it. Both emblems are named "medical-emblem", so
  // the swap is a remove-and-replace on the body.
  const oldEmblem = body.getObjectByName("medical-emblem");
  if (oldEmblem) {
    const { depth, height } = body.geometry.parameters;
    const wallTopY = height / 2;
    const onFacade = ((h >>> 16) & 1) === 1;
    body.remove(oldEmblem);
    if (onFacade) {
      body.add(createMedicalEmblem(true, -depth / 2, wallTopY));
    } else {
      body.add(createMedicalEmblem(false, depth / 4, wallTopY));
    }
  }

  // Emblem color: shift hue within the red range. The shared medical
  // material is cloned before recoloring so one facility's color never
  // leaks to another building.
  const emblem = body.getObjectByName("medical-emblem");
  if (emblem) {
    for (const part of emblem.children) {
      if (
        part instanceof THREE.Mesh &&
        part.material instanceof THREE.MeshStandardMaterial
      ) {
        const varied = part.material.clone();
        const baseHue = new THREE.Color(ACCENT_MEDICAL).getHSL({
          h: 0,
          s: 0,
          l: 0,
        }).h;
        const hueShift = ((h >>> 20) % 9) / 100; // 0.00 to 0.08
        varied.color.setHSL((baseHue + hueShift) % 1.0, 0.62, 0.54);
        part.material = varied;
      }
    }
  }

  // Accent pass: rooftop mechanicals and a subtle facade tone derive from
  // a secondary stream. Remove-then-rebuild keeps repeated variation stable.
  const accent = stream(seed, 9);
  removeByPrefix(body, "medical-clutter");

  const bodyMaterial = body.material;
  if (
    bodyMaterial instanceof THREE.MeshStandardMaterial &&
    body.userData["medical-toned"] !== true
  ) {
    // Tone shift of a few percent lightness; the userData flag keeps a
    // second variation pass from compounding the shift.
    const varied = bodyMaterial.clone();
    const hsl = { h: 0, s: 0, l: 0 };
    varied.color.getHSL(hsl);
    varied.color.setHSL(
      hsl.h,
      hsl.s,
      Math.min(1, Math.max(0, hsl.l + (((accent >>> 16) % 7) - 3) * 0.012))
    );
    body.material = varied;
    body.userData["medical-toned"] = true;
  }

  const {
    width: medWidth,
    depth: medDepth,
    height: medHeight,
  } = body.geometry.parameters;
  const unitCount = 1 + ((accent >>> 2) % 2);
  for (let i = 0; i < unitCount; i++) {
    const unit = createAcUnit(`medical-clutter-ac-${i}`);
    unit.position.set(
      (i === 0 ? -1 : 1) * medWidth * 0.2,
      medHeight / 2 + ROOF_SLAB_THICKNESS,
      -medDepth * 0.22
    );
    body.add(unit);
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
