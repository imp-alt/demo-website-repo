import * as THREE from "three";
import {
  ROOF_SLAB_THICKNESS,
  createDepotVent,
  createMeterBox,
} from "./municipal-geometry.js";
import { ACCENT_SIGN } from "../render/palette.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import { createCupola } from "./variants/accessories.js";

/**
 * Deterministically varies a municipal service building mesh based on
 * a seed.
 *
 * Uses the seed to derive:
 * - Body width/depth scale (0.85–1.2) so buildings aren't all the same
 *   size; roof attachments and props are children of the body, so they
 *   follow.
 * - Depot roof-vent count (0–3) along the ridge, rebuilt from the seed.
 * - Utility-office meter-box count (0–2) on the north face, rebuilt
 *   from the seed.
 * - Signage: hue shift within the warm range, or removal when the seed's
 *   sign bit selects absence.
 *
 * A secondary stream (see `src/buildings/variants`) sometimes crowns a
 * utility office with a small civic cupola, the silhouette marker that
 * separates public buildings from plain sheds.
 *
 * The function mutates the group in place and returns it for chaining.
 * The building entity's `dimensions` describe the base mesh; after
 * variation the seed is the visual source of truth (same trade-off as
 * varyWasteFacility).
 *
 * @param mesh - The municipal service building group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyMunicipalBuilding(
  mesh: THREE.Group,
  seed: number
): THREE.Group {
  const h = hashSeed(seed);

  // The body carries the base dimensions; geometry parameters are
  // unaffected by the scale applied below, so re-varying stays stable.
  const body = mesh.getObjectByName("municipal-body");
  if (
    !(body instanceof THREE.Mesh) ||
    !(body.geometry instanceof THREE.BoxGeometry)
  ) {
    return mesh;
  }
  const { width, depth, height } = body.geometry.parameters;
  const wallTopY = height / 2;
  const groundY = -height / 2;

  // Body scale: vary width and depth between 0.85 and 1.2.
  const scaleX = 0.85 + ((h >>> 8) % 36) / 100;
  const scaleZ = 0.85 + ((h >>> 12) % 36) / 100;
  body.scale.set(scaleX, 1.0, scaleZ);

  // The depot is the kind whose roof group carries gable slabs; the
  // utility office's flat roof is a single mesh named "municipal-roof".
  const isDepot = hasDepotRoof(body);

  if (isDepot) {
    // Vents: rebuild 0–3 extraction hoods along the ridge, positioned
    // from the body's unscaled dimensions.
    const ventCount = (h >>> 16) % 4;
    removeChildrenNamed(body, "municipal-vent");
    const ventSpan = width * 0.44;
    for (let i = 0; i < ventCount; i++) {
      const offset =
        ventCount === 1 ? 0 : -ventSpan / 2 + (i * ventSpan) / (ventCount - 1);
      body.add(createDepotVent(offset, wallTopY, `municipal-vent-${i}`));
    }
  } else {
    // Meters: rebuild 0–2 meter boxes on the north face, positioned
    // from the body's unscaled dimensions.
    const meterCount = (h >>> 16) % 3;
    removeChildrenNamed(body, "municipal-meter");
    const meterOffsets = [-width * 0.2, width * 0.2].slice(0, meterCount);
    for (const [i, x] of meterOffsets.entries()) {
      body.add(createMeterBox(x, depth, groundY, `municipal-meter-${i}`));
    }
  }

  // Accent pass: a cupola crowns utility offices only — depots carry the
  // gable ridge instead. Remove-then-rebuild keeps repeated variation stable.
  const accent = stream(seed, 13);
  removeByPrefix(body, "municipal-cupola");
  if (!isDepot && (accent & 1) === 1) {
    const cupola = createCupola("municipal-cupola");
    // Body-local coordinates: west half of the flat roof, clear of the
    // east annex wing and the north-face meters.
    cupola.position.set(
      -width * 0.2,
      wallTopY + ROOF_SLAB_THICKNESS,
      -depth * 0.15
    );
    body.add(cupola);
  }

  // Signage: shift hue within the warm range, or remove the band
  // entirely. The shared sign material is cloned before recoloring so
  // one building's color never leaks to another.
  const sign = body.getObjectByName("municipal-sign");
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

  return mesh;
}

/**
 * Reports whether a body carries the depot's gable roof, used to pick
 * the kind-specific variation branch.
 *
 * @param body - The body mesh to inspect.
 * @returns True when a child named "municipal-roof" holds gable slabs.
 */
function hasDepotRoof(body: THREE.Object3D): boolean {
  const roof = body.getObjectByName("municipal-roof");
  return (
    roof instanceof THREE.Group &&
    roof.children.some((child) => child.name.startsWith("municipal-roof-"))
  );
}

/**
 * Removes every descendant of `root` whose name starts with `prefix`.
 *
 * @param root - Object whose subtree is scanned.
 * @param prefix - Name prefix identifying the removable children.
 */
function removeChildrenNamed(root: THREE.Object3D, prefix: string): void {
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
