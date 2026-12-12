import * as THREE from "three";
import { createStationBench } from "./station-geometry.js";
import { ACCENT_SIGN } from "../render/palette.js";
import { hashSeed, stream, removeByPrefix } from "./variants/seeded.js";

/**
 * Deterministically varies a station mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Bench count (1–3) under the canopy, rebuilt from the seed.
 * - Platform-edge strip: hue shift within the warm range, or removal when
 *   the seed's sign bit selects absence.
 *
 * A secondary stream (see `src/buildings/variants`) tints the gable slabs
 * a few percent lighter or darker between stations, so no two platforms
 * read identical while every tone stays inside the diorama palette.
 *
 * The function mutates the group in place and returns it for chaining.
 *
 * @param mesh - The station group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyStationMesh(mesh: THREE.Group, seed: number): THREE.Group {
  const h = hashSeed(seed);

  const body = mesh.getObjectByName("station-body");
  if (!(body instanceof THREE.Group)) {
    return mesh;
  }

  const platform = body.getObjectByName("station-platform");
  const platformParams =
    platform instanceof THREE.Mesh &&
    platform.geometry instanceof THREE.BoxGeometry
      ? platform.geometry.parameters
      : { width: 16, depth: 9 };
  const baseWidth = platformParams.width;

  // Benches: rebuild 1–3 bench blocks under the canopy, evenly spaced.
  const benchCount = 1 + ((h >>> 20) % 3);
  removeByPrefix(body, "station-bench");
  const benchSpan = baseWidth * 0.7;
  for (let i = 0; i < benchCount; i++) {
    const offset =
      benchCount === 1
        ? 0
        : -benchSpan / 2 + (i * benchSpan) / (benchCount - 1);
    body.add(createStationBench(offset, -0.4, `station-bench-${i}`));
  }

  // Edge strip: shift hue within the warm range, or remove it entirely.
  // The shared material is cloned before recoloring so one station's color
  // never leaks to another building.
  const strip = body.getObjectByName("station-edge-strip");
  if (strip instanceof THREE.Mesh) {
    if ((h >>> 24) % 4 === 0) {
      body.remove(strip);
    } else if (strip.material instanceof THREE.MeshStandardMaterial) {
      const varied = strip.material.clone();
      const baseHue = new THREE.Color(ACCENT_SIGN).getHSL({
        h: 0,
        s: 0,
        l: 0,
      }).h;
      const hueShift = ((h >>> 26) % 8) / 100; // 0.00 to 0.07
      varied.color.setHSL((baseHue + hueShift) % 1.0, 0.85, 0.6);
      strip.material = varied;
    }
  }

  // Accent pass: gable tint derives from a secondary stream. The userData
  // flag keeps a second pass from compounding the shift.
  const accent = stream(seed, 12);
  const southRoof = body.getObjectByName("station-roof-south");
  if (
    southRoof instanceof THREE.Mesh &&
    southRoof.material instanceof THREE.MeshStandardMaterial &&
    body.userData["station-tinted"] !== true
  ) {
    const lightnessDelta = (((accent >>> 4) % 7) - 3) * 0.01;
    for (const name of ["station-roof-south", "station-roof-north"]) {
      const slab = body.getObjectByName(name);
      if (
        slab instanceof THREE.Mesh &&
        slab.material instanceof THREE.MeshStandardMaterial
      ) {
        const varied = slab.material.clone();
        const hsl = { h: 0, s: 0, l: 0 };
        varied.color.getHSL(hsl);
        varied.color.setHSL(
          hsl.h,
          hsl.s,
          Math.min(1, Math.max(0, hsl.l + lightnessDelta))
        );
        slab.material = varied;
      }
    }
    body.userData["station-tinted"] = true;
  }

  return mesh;
}
