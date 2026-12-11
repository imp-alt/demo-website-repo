import * as THREE from "three";
import {
  ROOF_SLAB_THICKNESS,
  createChimney,
  createFlatRoof,
  createSawtoothRoof,
} from "./factory-geometry.js";
import { ACCENT_SIGN } from "../render/palette.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import { createExhaustFan } from "./variants/accessories.js";

/**
 * Deterministically varies a factory mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.85–1.2) so factories aren't all the same
 *   size; facade attachments are children of the body, so they follow.
 * - Chimney count (1–3), rebuilding the stacks from the seed.
 * - Roof style: flat slab or sawtooth (north-light) workshop roof.
 * - Signage: hue shift within the warm range, or removal when the seed's
 *   sign bit selects absence.
 *
 * A secondary stream (see `src/buildings/variants`) adds cowl exhaust
 * fans across the south half of a flat roof and shifts the facade tone
 * slightly between neighbouring factories.
 *
 * The function mutates the group in place and returns it for chaining.
 * The factory entity's `dimensions` describe the base mesh; after
 * variation the seed is the visual source of truth (same trade-off as
 * varyHouse).
 *
 * @param mesh - The factory group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyFactory(mesh: THREE.Group, seed: number): THREE.Group {
  const h = hashSeed(seed);

  // The body carries the base dimensions; geometry parameters are
  // unaffected by the scale applied below, so re-varying stays stable.
  const body = mesh.getObjectByName("factory-body");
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

  // Roof style: swap the flat slab for the sawtooth style when the seed
  // selects it. Both builders are named "factory-roof", so the swap is a
  // remove-and-replace on the body.
  const oldRoof = body.getObjectByName("factory-roof");
  if (oldRoof) {
    body.remove(oldRoof);
  }
  const sawtooth = ((h >>> 16) & 1) === 1;
  body.add(
    sawtooth
      ? createSawtoothRoof(width, depth, wallTopY)
      : createFlatRoof(width, depth, wallTopY)
  );

  // Chimney count: rebuild 1–3 stacks spread across the north side of
  // the roof, positioned from the body's unscaled dimensions.
  const chimneyCount = 1 + ((h >>> 20) % 3);
  const staleChimneys: THREE.Mesh[] = [];
  body.traverse((child) => {
    if (
      child instanceof THREE.Mesh &&
      child.name.startsWith("factory-chimney")
    ) {
      staleChimneys.push(child);
    }
  });
  for (const chimney of staleChimneys) {
    body.remove(chimney);
  }
  const chimneySpan = width - 2;
  for (let i = 0; i < chimneyCount; i++) {
    const offset =
      chimneyCount === 1
        ? 0
        : -chimneySpan / 2 + (i * chimneySpan) / (chimneyCount - 1);
    body.add(
      createChimney(offset, -depth / 4, wallTopY, `factory-chimney-${i}`)
    );
  }

  // Signage: shift hue within the warm range, or remove the band
  // entirely. The shared sign material is cloned before recoloring so
  // one factory's color never leaks to another building.
  const sign = body.getObjectByName("factory-sign");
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

  // Accent pass: exhaust fans and a subtle facade tone derive from a
  // secondary stream. Remove-then-rebuild keeps repeated variation stable.
  const accent = stream(seed, 6);
  removeByPrefix(body, "factory-fan");

  const bodyMaterial = body.material;
  if (
    bodyMaterial instanceof THREE.MeshStandardMaterial &&
    body.userData["factory-toned"] !== true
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
    body.userData["factory-toned"] = true;
  }

  if (!sawtooth) {
    const roofNode = body.getObjectByName("factory-roof");
    if (roofNode) {
      // Fan count varies one to two; the south half stays clear of the
      // chimneys that own the north side.
      const fanCount = 1 + ((accent >>> 2) % 2);
      const fanSpan = width * 0.5;
      for (let i = 0; i < fanCount; i++) {
        const offset =
          fanCount === 1 ? 0 : -fanSpan / 2 + (i * fanSpan) / (fanCount - 1);
        const fan = createExhaustFan(`factory-fan-${i}`);
        fan.position.set(offset, ROOF_SLAB_THICKNESS / 2, depth * 0.24);
        roofNode.add(fan);
      }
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
