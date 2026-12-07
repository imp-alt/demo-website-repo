import * as THREE from "three";
import { windowMaterial } from "../render/materials.js";

/**
 * Deterministically varies a house mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.8–1.2) so houses aren't all the same size.
 * - Roof color hue shift within the warm palette range (terracotta variations).
 * - Window count (1–3 per face) for visual variety.
 * - Optional chimney accessory if the seed's bit 16 is set.
 *
 * The function mutates the group in place and returns it for chaining.
 *
 * @param mesh - The house group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyHouse(mesh: THREE.Group, seed: number): THREE.Group {
  const h = hashSeed(seed);

  // Body scale: vary width and depth between 0.8 and 1.2.
  const scaleX = 0.8 + ((h >> 8) % 40) / 100;
  const scaleZ = 0.8 + ((h >> 12) % 40) / 100;

  // Find the walls mesh (first child) and scale it.
  const walls = mesh.children[0] as THREE.Mesh;
  if (walls && walls.geometry instanceof THREE.BoxGeometry) {
    walls.scale.set(scaleX, 1.0, scaleZ);
  }

  // Roof color: shift hue within warm range (0.0–0.15, i.e. red to orange).
  const roof = mesh.children[1] as THREE.Mesh;
  if (roof && roof.material instanceof THREE.MeshStandardMaterial) {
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

  // Window count: vary between 1 and 3 per face.
  // The base mesh has 2 windows (children[2] and children[3]).
  // We'll add or remove windows based on the seed.
  const windowCount = 1 + ((h >> 20) % 3); // 1, 2, or 3.
  const existingWindows = mesh.children.filter(
    (child) =>
      child instanceof THREE.Mesh &&
      child.material instanceof THREE.MeshStandardMaterial &&
      child.material.color.getHex() === 0x6ec4e8 // ACCENT_WINDOW
  );

  // Remove excess windows if windowCount < existing.
  while (existingWindows.length > windowCount) {
    const toRemove = existingWindows.pop();
    if (toRemove) {
      mesh.remove(toRemove);
    }
  }

  // Add more windows if windowCount > existing.
  // We'll place them symmetrically on the front face.
  const frontFaceZ = 2.05; // Approximate front face position.
  const windowGeometry = new THREE.BoxGeometry(0.8, 0.8, 0.1);
  // Shared window material, so varied windows glow with the day/night cycle
  // like every other building window.

  while (existingWindows.length < windowCount) {
    const idx = existingWindows.length;
    const xOffset = (idx - (windowCount - 1) / 2) * 1.2;
    const newWindow = new THREE.Mesh(windowGeometry, windowMaterial);
    newWindow.position.set(xOffset, 1.5, frontFaceZ);
    mesh.add(newWindow);
    existingWindows.push(newWindow);
  }

  // Chimney: add if bit 24 is set.
  if ((h >> 24) & 1) {
    const chimneyGeometry = new THREE.BoxGeometry(0.4, 1.2, 0.4);
    const chimneyMaterial = new THREE.MeshStandardMaterial({
      color: 0x8b4513, // Saddle brown for chimney.
      roughness: 0.9,
      metalness: 0.0,
    });
    const chimney = new THREE.Mesh(chimneyGeometry, chimneyMaterial);
    chimney.position.set(1.0, 4.5, 0); // On the roof, offset to one side.
    chimney.castShadow = true;
    chimney.receiveShadow = true;
    mesh.add(chimney);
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
