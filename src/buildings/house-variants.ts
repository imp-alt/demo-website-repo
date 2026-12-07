import * as THREE from "three";
import { HOUSE_ROOF_HEIGHT } from "./house-geometry.js";
import { windowMaterial } from "../render/materials.js";

/** Depth the chimney base sinks into the pyramid roof surface. */
const CHIMNEY_SINK = 0.2;

/**
 * Deterministically varies a house mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.8–1.2) so houses aren't all the same size.
 * - Roof color hue shift within the warm palette range (terracotta variations).
 * - Window count (1–3) for visual variety; the third window goes on the
 *   east face.
 * - Optional chimney accessory if the seed's bit 16 is set, seated on
 *   the pyramid roof surface.
 *
 * The roof, windows, and door are named children of the walls mesh, and
 * every varied placement is derived from `walls.geometry.parameters` in
 * walls-local coordinates, so nothing detaches when the walls are
 * rescaled by the seed.
 *
 * The function mutates the group in place and returns it for chaining.
 *
 * @param mesh - The house group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyHouse(mesh: THREE.Group, seed: number): THREE.Group {
  const h = hashSeed(seed);

  const walls = mesh.getObjectByName("house-walls");
  if (
    !(walls instanceof THREE.Mesh) ||
    !(walls.geometry instanceof THREE.BoxGeometry)
  ) {
    return mesh;
  }
  const { width, depth, height } = walls.geometry.parameters;

  // Body scale: vary width and depth between 0.8 and 1.2. Roof, windows,
  // and door are children of the walls, so they follow the scale.
  const scaleX = 0.8 + ((h >> 8) % 40) / 100;
  const scaleZ = 0.8 + ((h >> 12) % 40) / 100;
  walls.scale.set(scaleX, 1.0, scaleZ);

  // Roof color: shift hue within warm range (0.0–0.15, i.e. red to orange).
  const roof = walls.getObjectByName("house-roof");
  if (
    roof instanceof THREE.Mesh &&
    roof.material instanceof THREE.MeshStandardMaterial
  ) {
    const hueShift = ((h >> 16) % 15) / 100; // 0.0 to 0.14
    const baseHue = 0.05; // Terracotta base hue.
    const color = new THREE.Color().setHSL(
      (baseHue + hueShift) % 1.0,
      0.6,
      0.5
    );
    roof.material = roof.material.clone();
    roof.material.color = color;
  }

  // Window count: vary between 1 and 3. The base mesh has two windows on
  // the front face (house-window-0/1); the seed removes one or adds a
  // third on the east face. All placements are walls-local.
  const windowCount = 1 + ((h >> 20) % 3); // 1, 2, or 3.
  const windowRight = walls.getObjectByName("house-window-1");

  if (windowCount === 1 && windowRight) {
    walls.remove(windowRight);
  }

  if (windowCount === 3) {
    const eastWindow = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.8, 0.8),
      windowMaterial
    );
    eastWindow.name = "house-window-2";
    eastWindow.position.set(width / 2 + 0.05, 0, 0);
    eastWindow.castShadow = false;
    eastWindow.receiveShadow = false;
    walls.add(eastWindow);
  }

  // Chimney: add if bit 24 is set, seated on the pyramid roof surface.
  // The roof is a 4-segment cone rotated 45°, so in walls-local
  // coordinates its base square edges sit at max(|x|, |z|) = a, with
  // a = roofRadius / sqrt(2); the surface height falls off linearly from
  // the apex at the wall top + HOUSE_ROOF_HEIGHT.
  if ((h >> 24) & 1) {
    const roofRadius = Math.sqrt(width * width + depth * depth) / 2 + 0.3;
    const a = roofRadius / Math.SQRT2;
    const side = ((h >> 26) & 1) === 1 ? 1 : -1;
    const x = side * width * 0.25;
    const surfaceY = height / 2 + HOUSE_ROOF_HEIGHT * (1 - Math.abs(x) / a);
    const chimneyGeometry = new THREE.BoxGeometry(0.4, 1.2, 0.4);
    const chimneyMaterial = new THREE.MeshStandardMaterial({
      color: 0x8b4513, // Saddle brown for chimney.
      roughness: 0.9,
      metalness: 0.0,
    });
    const chimney = new THREE.Mesh(chimneyGeometry, chimneyMaterial);
    chimney.name = "house-chimney";
    chimney.position.set(x, surfaceY - CHIMNEY_SINK + 0.6, 0);
    chimney.castShadow = true;
    chimney.receiveShadow = true;
    walls.add(chimney);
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
