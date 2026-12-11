/**
 * Deterministic helpers shared by the building accessory builders and the
 * per-category vary functions.
 *
 * Every choice these helpers derive is a pure function of its inputs, so
 * re-varying a mesh from the same seed always yields the same streetscape.
 */
import * as THREE from "three";

/**
 * Simple integer hash for deterministic seed-based variation.
 * Uses a variant of the FNV-1a algorithm adapted for 32-bit integers.
 * Identical to the private copy each category variant module carries; the
 * shared export exists so accessory streams derive from the same discipline.
 */
export function hashSeed(seed: number): number {
  let h = seed >>> 0;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = (h >> 16) ^ h;
  return h >>> 0;
}

/**
 * One independent deterministic variation stream.
 *
 * Each category's existing bits are fully allocated, so deeper accessories
 * read their choices from a salted secondary stream instead: one channel per
 * feature family keeps families from locking into step with each other.
 *
 * @param seed - The placement's variation seed.
 * @param channel - Feature-family channel index (stable per call site).
 * @returns A hashed 32-bit value for this channel.
 */
export function stream(seed: number, channel: number): number {
  return hashSeed((seed ^ Math.imul(channel + 1, 0x9e3779b1)) >>> 0);
}

/**
 * Removes every descendant of `root` whose name starts with `prefix`.
 *
 * Accessory passes run remove-then-rebuild so calling a vary function twice
 * never stacks duplicate props onto the mesh.
 *
 * @param root - Object whose subtree is scanned.
 * @param prefix - Name prefix identifying the removable children.
 */
export function removeByPrefix(root: THREE.Object3D, prefix: string): void {
  const stale: THREE.Object3D[] = [];
  root.traverse((child) => {
    if (child.name.startsWith(prefix)) {
      stale.push(child);
    }
  });
  for (const child of stale) {
    child.parent?.remove(child);
  }
}

/** Clamps a value into [0, 1] for HSL channels. */
export function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Derives a colour hex from a palette token by shifting its HSL channels.
 *
 * Accessories stay inside the warm diorama palette because every tone is a
 * transform of a palette token — no asset introduces a raw hex of its own.
 *
 * @param token - Base palette colour hex.
 * @param hueShift - Hue offset in turns (wraps).
 * @param satScale - Saturation multiplier around the token's saturation.
 * @param lightDelta - Lightness offset added to the token's lightness.
 * @returns The shifted colour as a hex number.
 */
export function shiftTokenHex(
  token: number,
  hueShift = 0,
  satScale = 1,
  lightDelta = 0
): number {
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(token).getHSL(hsl);
  return new THREE.Color()
    .setHSL(
      (hsl.h + hueShift + 1) % 1,
      clampUnit(hsl.s * satScale),
      clampUnit(hsl.l + lightDelta)
    )
    .getHex();
}
