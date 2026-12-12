import * as THREE from "three";
import { createZooTree, PAD_THICKNESS } from "./zoo-geometry.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import {
  createFlagpole,
  createFloodlight,
  BANNER_COLORS,
} from "./variants/accessories.js";

/** Secondary-stream channel indices for this category's accessory families. */
const TREE_CHANNEL = 31;
const LIGHT_CHANNEL = 37;
const FLAG_CHANNEL = 41;

/** Scatter area inside the fence line, keeping clear of the walkway. */
const SCATTER_HALF_X = 5.2;
const SCATTER_MIN_Z = -3.2;
const SCATTER_SPAN_Z = 6.4;
/** Walkway corridor half-width the scattered trees must stay out of. */
const WALKWAY_CLEARANCE = 1.8;

/** Maps a hashed stream value into [lo, hi). */
function span(value: number, lo: number, hi: number): number {
  return lo + (((value >>> 5) % 1000) / 999) * (hi - lo);
}

/**
 * Deterministically varies a zoo mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Two to four extra trees scattered inside the fence, kept clear of the
 *   entrance walkway so the sightline to the gate stays open.
 * - Zero or two floodlight poles flanking the gate.
 * - Zero or one flagpole with a palette-banner colour beside the walkway.
 *
 * Props are removed and rebuilt from the seed on every call, so re-varying
 * the same mesh never stacks duplicates. The function mutates the group in
 * place and returns it for chaining.
 *
 * @param mesh - The zoo group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyZoo(mesh: THREE.Group, seed: number): THREE.Group {
  removeByPrefix(mesh, "zoo-prop-");

  const treeCount = 2 + (stream(seed, TREE_CHANNEL) % 3);
  for (let i = 0; i < treeCount; i++) {
    let x = span(
      stream(seed, TREE_CHANNEL + i * 2),
      -SCATTER_HALF_X,
      SCATTER_HALF_X
    );
    const z = span(
      stream(seed, TREE_CHANNEL + i * 2 + 1),
      SCATTER_MIN_Z,
      SCATTER_MIN_Z + SCATTER_SPAN_Z
    );
    if (Math.abs(x) < WALKWAY_CLEARANCE && z > -1.0) {
      // Push the tree sideways out of the walkway corridor instead of
      // dropping it, keeping the scatter density stable per seed.
      const side = x === 0 ? 1 : Math.sign(x);
      x =
        side *
        (WALKWAY_CLEARANCE +
          0.4 +
          ((stream(seed, TREE_CHANNEL + 60 + i) >>> 3) % 200) / 100);
    }
    const tree = createZooTree(`zoo-prop-tree-${i}`);
    tree.position.set(x, PAD_THICKNESS, z);
    mesh.add(tree);
  }

  if (stream(seed, LIGHT_CHANNEL) % 2 === 0) {
    for (const side of [1, -1] as const) {
      const light = createFloodlight(
        `zoo-prop-light-${side === 1 ? "east" : "west"}`
      );
      light.position.set(side * 2.4, PAD_THICKNESS, 3.6);
      mesh.add(light);
    }
  }

  if (stream(seed, FLAG_CHANNEL) % 2 === 0) {
    const bannerColor =
      BANNER_COLORS[
        (stream(seed, FLAG_CHANNEL + 2) >>> 3) % BANNER_COLORS.length
      ];
    const poleSide = stream(seed, FLAG_CHANNEL + 4) % 2 === 0 ? 1 : -1;
    const pole = createFlagpole("zoo-prop-flag", bannerColor);
    pole.position.set(poleSide * 2.2, PAD_THICKNESS, 2.6);
    mesh.add(pole);
  }

  return mesh;
}
