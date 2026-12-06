import * as THREE from "three";

/**
 * Deterministically varies a citizen mesh's appearance based on a seed.
 *
 * Uses the seed to derive body color (hue rotation), height scale, and
 * a simple accessory (hat or none) so that two citizens with different
 * seeds are visually distinguishable.
 *
 * The function mutates the mesh in place and returns it for chaining.
 */
export function varyAppearance(mesh: THREE.Mesh, seed: number): THREE.Mesh {
  // Derive deterministic values from the seed using a simple hash.
  const h = hashSeed(seed);

  // Body color: vary hue across the spectrum, keep saturation and lightness
  // in a pleasant range.
  const hue = (h % 360) / 360;
  const color = new THREE.Color();
  color.setHSL(hue, 0.6, 0.55);

  const material = mesh.material as THREE.MeshStandardMaterial;
  material.color = color;

  // Height scale: vary between 0.8 and 1.2 based on seed.
  const heightScale = 0.8 + ((h >> 8) % 40) / 100;
  mesh.scale.set(1.0, heightScale, 1.0);

  // Accessory: add a small box "hat" if the seed's bit 16 is set.
  if ((h >> 16) & 1) {
    const hatGeometry = new THREE.BoxGeometry(0.4, 0.15, 0.4);
    const hatMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setHSL((hue + 0.5) % 1.0, 0.5, 0.4),
      roughness: 0.7,
      metalness: 0.0,
    });
    const hat = new THREE.Mesh(hatGeometry, hatMaterial);
    // Position hat on top of the capsule. Capsule top is at y = 0.8 (half
    // of total height 1.6) relative to mesh center, scaled by heightScale.
    hat.position.set(0, 0.8 * heightScale + 0.075, 0);
    hat.castShadow = true;
    mesh.add(hat);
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
