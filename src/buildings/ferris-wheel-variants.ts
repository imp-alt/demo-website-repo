import * as THREE from "three";
import { createGondolaRing, PAD_THICKNESS } from "./ferris-wheel-geometry.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import { createFloodlight } from "./variants/accessories.js";

/** Secondary-stream channel indices for this category's accessory families. */
const GONDOLAS_CHANNEL = 21;
const LIGHT_CHANNEL = 23;

/** Cabins stand just outside the south apron corners when lights are added. */
const LIGHT_SPOTS: readonly [number, number][] = [
  [-5.4, 3.2],
  [5.4, -3.2],
];

/**
 * Deterministically varies a ferris-wheel mesh based on a seed.
 *
 * Uses the seed to derive:
 * - The cabin count around the rim (8–12), rebuilt from the shared ring
 *   builder so re-varying never stacks duplicate cabins.
 * - Zero or two floodlight poles at opposite apron corners, lighting the
 *   wheel after dusk.
 *
 * The function mutates the group in place and returns it for chaining.
 *
 * @param mesh - The wheel group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyFerrisWheel(mesh: THREE.Group, seed: number): THREE.Group {
  const oldRing = mesh.getObjectByName("ferris-wheel-gondolas");
  if (oldRing !== undefined) {
    oldRing.parent?.remove(oldRing);
  }
  const cabinCount = 8 + (stream(seed, GONDOLAS_CHANNEL) % 5);
  mesh.add(createGondolaRing(cabinCount));

  removeByPrefix(mesh, "ferris-wheel-prop-");
  if (stream(seed, LIGHT_CHANNEL) % 2 === 0) {
    for (let i = 0; i < LIGHT_SPOTS.length; i++) {
      const [x, z] = LIGHT_SPOTS[i];
      const light = createFloodlight(`ferris-wheel-prop-light-${i}`);
      light.position.set(x, PAD_THICKNESS, z);
      mesh.add(light);
    }
  }

  return mesh;
}
