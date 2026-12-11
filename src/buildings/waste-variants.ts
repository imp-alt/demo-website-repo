import * as THREE from "three";
import {
  STACK_HEIGHT,
  createWasteStack,
  createWasteBunker,
} from "./waste-geometry.js";
import { ACCENT_SIGN } from "../render/palette.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import { createBeacon } from "./variants/accessories.js";

/**
 * Deterministically varies a waste facility mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.85–1.2) so facilities aren't all the same
 *   size; roof attachments are children of the body, so they follow.
 * - Vent/chimney stack count (1–3) above the processing hall, rebuilt
 *   from the seed.
 * - Storage bunker count (0–2) flanking the hall, rebuilt from the seed.
 * - Signage: hue shift within the warm range, or removal when the seed's
 *   sign bit selects absence.
 *
 * A secondary stream (see `src/buildings/variants`) sometimes caps the
 * lead vent stack with a glowing warning beacon, the working-facility
 * marker read from across the neighbourhood.
 *
 * The function mutates the group in place and returns it for chaining.
 * The facility entity's `dimensions` describe the base mesh; after
 * variation the seed is the visual source of truth (same trade-off as
 * varyWarehouse).
 *
 * @param mesh - The waste facility group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyWasteFacility(
  mesh: THREE.Group,
  seed: number
): THREE.Group {
  const h = hashSeed(seed);

  // The body carries the base dimensions; geometry parameters are
  // unaffected by the scale applied below, so re-varying stays stable.
  const body = mesh.getObjectByName("waste-body");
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

  // Stacks: rebuild 1–3 vent/chimney stacks above the processing hall,
  // positioned from the body's unscaled dimensions.
  const stackCount = 1 + ((h >>> 16) % 3);
  const staleStacks: THREE.Object3D[] = [];
  body.traverse((child) => {
    if (child.name.startsWith("waste-stack")) {
      staleStacks.push(child);
    }
  });
  for (const stack of staleStacks) {
    // Stacks are direct children of the body; remove from the actual parent.
    stack.parent?.remove(stack);
  }
  const stackSpan = width * 0.24;
  for (let i = 0; i < stackCount; i++) {
    const offset =
      stackCount === 1
        ? 0
        : -stackSpan / 2 + (i * stackSpan) / (stackCount - 1);
    body.add(
      createWasteStack(offset, -depth * 0.2, wallTopY, `waste-stack-${i}`)
    );
  }

  // Bunkers: rebuild 0–2 storage bunkers flanking the hall, or none at
  // all when the seed selects an unadorned roof.
  const bunkerCount = (h >>> 20) % 3;
  const staleBunkers: THREE.Object3D[] = [];
  body.traverse((child) => {
    if (child.name.startsWith("waste-bunker")) {
      staleBunkers.push(child);
    }
  });
  for (const bunker of staleBunkers) {
    body.remove(bunker);
  }
  const bunkerOffsets = [-width * 0.32, width * 0.32].slice(0, bunkerCount);
  for (const [i, x] of bunkerOffsets.entries()) {
    body.add(
      createWasteBunker(x, -depth * 0.28, wallTopY, `waste-bunker-${i}`)
    );
  }

  // Signage: shift hue within the warm range, or remove the band
  // entirely. The shared sign material is cloned before recoloring so
  // one facility's color never leaks to another building.
  const sign = body.getObjectByName("waste-sign");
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

  // Accent pass: a warning beacon on the lead stack derives from a
  // secondary stream. Remove-then-rebuild keeps repeated variation stable.
  const accent = stream(seed, 11);
  removeByPrefix(body, "waste-beacon");
  if ((accent & 1) === 1) {
    const leadStack = body.getObjectByName("waste-stack-0");
    if (leadStack instanceof THREE.Mesh) {
      const beacon = createBeacon("waste-beacon-0");
      // Stack-local coordinates: the cylinder is centred on its origin.
      beacon.position.set(0, STACK_HEIGHT / 2 + 0.11, 0);
      leadStack.add(beacon);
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
