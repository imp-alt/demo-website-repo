import * as THREE from "three";
import {
  ROOF_SLAB_THICKNESS,
  createLoadingDock,
  createSilo,
} from "./warehouse-geometry.js";
import { ACCENT_SIGN } from "../render/palette.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import { createRoofDome } from "./variants/accessories.js";

/**
 * Deterministically varies a warehouse mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.85–1.2) so warehouses aren't all the same
 *   size; facade attachments are children of the body, so they follow.
 * - Loading-dock count (1–3), rebuilding the docks from the seed.
 * - Silo presence and count (0–3), positioned from the body's unscaled
 *   dimensions.
 * - Signage: hue shift within the warm range, or removal when the seed's
 *   sign bit selects absence.
 *
 * A secondary stream (see `src/buildings/variants`) rows rounded vent
 * domes across the south half of the flat roof and shifts the facade tone
 * slightly between neighbouring warehouses.
 *
 * The function mutates the group in place and returns it for chaining.
 * The warehouse entity's `dimensions` describe the base mesh; after
 * variation the seed is the visual source of truth (same trade-off as
 * varyFactory).
 *
 * @param mesh - The warehouse group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyWarehouse(mesh: THREE.Group, seed: number): THREE.Group {
  const h = hashSeed(seed);

  // The body carries the base dimensions; geometry parameters are
  // unaffected by the scale applied below, so re-varying stays stable.
  const body = mesh.getObjectByName("warehouse-body");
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

  // Loading-dock count: rebuild 1–3 docks spread across the south face,
  // positioned from the body's unscaled dimensions.
  const dockCount = 1 + ((h >>> 16) % 3);
  const staleDocks: THREE.Object3D[] = [];
  body.traverse((child) => {
    if (child.name.startsWith("warehouse-dock")) {
      staleDocks.push(child);
    }
  });
  for (const dock of staleDocks) {
    // Docks are direct children of the body; remove from the actual parent.
    dock.parent?.remove(dock);
  }
  const dockSpan = width - 4;
  for (let i = 0; i < dockCount; i++) {
    const offset =
      dockCount === 1 ? 0 : -dockSpan / 2 + (i * dockSpan) / (dockCount - 1);
    body.add(createLoadingDock(offset, width, depth, `warehouse-dock-${i}`));
  }

  // Silos: rebuild 0–3 silos across the north side of the roof, or none
  // at all when the seed selects an unadorned bulk store.
  const siloCount = (h >>> 20) % 4;
  const staleSilos: THREE.Mesh[] = [];
  body.traverse((child) => {
    if (
      child instanceof THREE.Mesh &&
      child.name.startsWith("warehouse-silo")
    ) {
      staleSilos.push(child);
    }
  });
  for (const silo of staleSilos) {
    body.remove(silo);
  }
  const siloSpan = width - 2;
  for (let i = 0; i < siloCount; i++) {
    const offset =
      siloCount === 1 ? 0 : -siloSpan / 2 + (i * siloSpan) / (siloCount - 1);
    body.add(createSilo(offset, -depth / 4, wallTopY, `warehouse-silo-${i}`));
  }

  // Signage: shift hue within the warm range, or remove the band
  // entirely. The shared sign material is cloned before recoloring so
  // one warehouse's color never leaks to another building.
  const sign = body.getObjectByName("warehouse-sign");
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

  // Accent pass: roof domes and a subtle facade tone derive from a
  // secondary stream. Remove-then-rebuild keeps repeated variation stable.
  const accent = stream(seed, 7);
  removeByPrefix(body, "warehouse-dome");

  const bodyMaterial = body.material;
  if (
    bodyMaterial instanceof THREE.MeshStandardMaterial &&
    body.userData["warehouse-toned"] !== true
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
    body.userData["warehouse-toned"] = true;
  }

  // Domes: two to four ventilators across the south half of the roof,
  // clear of the silos that own the north side. Bases sink halfway into
  // the slab so no gap shows under any roof seam.
  const domeCount = 2 + ((accent >>> 2) % 3);
  const domeSpan = width - 3;
  for (let i = 0; i < domeCount; i++) {
    const offset =
      domeCount === 1 ? 0 : -domeSpan / 2 + (i * domeSpan) / (domeCount - 1);
    const dome = createRoofDome(`warehouse-dome-${i}`);
    dome.position.set(
      offset,
      wallTopY + ROOF_SLAB_THICKNESS * 0.5,
      depth * 0.2
    );
    body.add(dome);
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
