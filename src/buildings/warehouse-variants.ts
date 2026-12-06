import * as THREE from "three";
import {
  ACCENT_SIGN,
  BUILDING_ROOF,
  VEGETATION_FOLIAGE,
} from "../render/palette.js";
import {
  SILO_HEIGHT,
  SILO_OFFSET,
  createLoadingDock,
  createSilos,
} from "./warehouse-geometry.js";

/** Sign colors the seed picks from (palette tokens). */
const SIGN_COLORS = [ACCENT_SIGN, BUILDING_ROOF, VEGETATION_FOLIAGE];

/**
 * Deterministically varies a warehouse mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.85–1.15) so warehouses aren't all the
 *   same size.
 * - Loading dock door count (1–3), rebuilding the dock group.
 * - Silo count (1–3), height (0.8–1.2× the base), and cap style; the
 *   cluster is rebuilt and repositioned clear of the rescaled body.
 * - Signage colour from the warm palette and panel width.
 *
 * The function mutates the group in place and returns it for chaining.
 * The warehouse entity's `dimensions` describe the base mesh; after
 * variation the seed is the visual source of truth (same trade-off as
 * varyOffice).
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

  // Body scale: vary width and depth between 0.85 and 1.15. Facade
  // attachments are children of the body mesh, so they follow the scale.
  const scaleX = 0.85 + ((h >> 8) % 31) / 100;
  const scaleZ = 0.85 + ((h >> 12) % 31) / 100;
  body.scale.set(scaleX, 1.0, scaleZ);

  // Loading dock: rebuild with the seed's door count.
  const doorCount = 1 + ((h >> 16) % 3);
  const oldDock = body.getObjectByName("warehouse-dock");
  if (oldDock) {
    body.remove(oldDock);
  }
  body.add(createLoadingDock(width, depth, height, doorCount));

  // Silos: rebuild with the seed's count, height, and cap style, then
  // position the cluster clear of the rescaled body's east face.
  const siloCount = 1 + ((h >> 20) % 3);
  const siloHeight = SILO_HEIGHT * (0.8 + ((h >> 24) % 5) / 10);
  const capped = ((h >> 28) & 1) === 1;
  const oldSilos = mesh.getObjectByName("warehouse-silos");
  if (oldSilos) {
    mesh.remove(oldSilos);
  }
  mesh.add(
    createSilos(
      siloCount,
      siloHeight,
      capped,
      (width * scaleX) / 2 + SILO_OFFSET
    )
  );

  // Signage: clone the shared sign material before recoloring so the
  // change stays on this warehouse, and vary the panel width.
  const sign = mesh.getObjectByName("warehouse-sign");
  if (
    sign instanceof THREE.Mesh &&
    sign.material instanceof THREE.MeshStandardMaterial
  ) {
    const varied = sign.material.clone();
    varied.color.setHex(SIGN_COLORS[h % SIGN_COLORS.length]);
    sign.material = varied;
    sign.scale.x = 0.75 + ((h >> 4) % 6) / 10; // 0.75 to 1.25.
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
