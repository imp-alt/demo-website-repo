import * as THREE from "three";
import { PAD_THICKNESS } from "./monument-geometry.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import {
  BANNER_COLORS,
  createFlagpole,
  createFloodlight,
} from "./variants/accessories.js";

/** Plaza half-extent; props stand just inside this line. */
const PLAZA_HALF = 3.4;

/** Secondary-stream channel indices for this category's accessory families. */
const LIGHT_CHANNEL = 3;
const FLAG_CHANNEL = 5;

/**
 * Deterministically varies a monument mesh based on a seed.
 *
 * The design silhouette itself comes from the entity's seeded design id
 * (see `monumentDesignFor`); this pass adds the street-level dressing on
 * top of it:
 *
 * - Zero to two floodlight poles lighting the south entrance from the
 *   plaza corners.
 * - Zero or one flagpole flanking the gate, its banner colour picked from
 *   the palette tokens.
 *
 * Props are removed and rebuilt from the seed on every call, so re-varying
 * the same mesh never stacks duplicates. The function mutates the group in
 * place and returns it for chaining.
 *
 * @param mesh - The monument group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyMonument(mesh: THREE.Group, seed: number): THREE.Group {
  removeByPrefix(mesh, "monument-prop-");

  const lightCount = stream(seed, LIGHT_CHANNEL) % 3;
  const lampSpots: readonly [number, number][] = [
    [-PLAZA_HALF, PLAZA_HALF],
    [PLAZA_HALF, PLAZA_HALF],
  ];
  for (let i = 0; i < lightCount; i++) {
    const [x, z] = lampSpots[i];
    const light = createFloodlight(`monument-prop-light-${i}`);
    light.position.set(x, PAD_THICKNESS, z);
    mesh.add(light);
  }

  if (stream(seed, FLAG_CHANNEL) % 2 === 0) {
    const bannerColor =
      BANNER_COLORS[
        (stream(seed, FLAG_CHANNEL + 2) >>> 3) % BANNER_COLORS.length
      ];
    const poleSide = stream(seed, FLAG_CHANNEL + 4) % 2 === 0 ? 1 : -1;
    const pole = createFlagpole("monument-prop-flag", bannerColor);
    pole.position.set(poleSide * 2.6, PAD_THICKNESS, PLAZA_HALF - 0.4);
    mesh.add(pole);
  }

  return mesh;
}
