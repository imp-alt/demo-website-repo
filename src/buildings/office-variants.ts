import * as THREE from "three";
import {
  FLOOR_HEIGHT,
  ROOF_SLAB_THICKNESS,
  createWindowGrid,
} from "./office-geometry.js";
import { stream, removeByPrefix } from "./variants/seeded.js";
import {
  createAcUnit,
  createAntenna,
  createSolarArray,
  createWaterTank,
} from "./variants/accessories.js";

/**
 * Deterministically varies an office mesh based on a seed.
 *
 * Uses the seed to derive:
 * - Floor count (2–6), which changes the body height and window rows.
 * - Window columns per face (2–5), changing the window pattern.
 * - Signage: hue shift within the warm sign range, or removal when the
 *   seed's sign bit is set to absent.
 *
 * A secondary stream (see `src/buildings/variants`) dresses the flat roof
 * with mechanical units and, per the seed, a water tank, a mast antenna,
 * or solar arrays, and shifts the facade tone slightly so neighbouring
 * offices never read as identical cream slabs.
 *
 * The function mutates the group in place and returns it for chaining.
 * The office entity's `dimensions` describe the base mesh; after variation
 * the seed is the visual source of truth (same trade-off as varyHouse).
 *
 * @param mesh - The office group to vary.
 * @param seed - The seed value for deterministic variation.
 */
export function varyOffice(mesh: THREE.Group, seed: number): THREE.Group {
  const h = hashSeed(seed);

  // The body carries the base dimensions; geometry parameters are
  // unaffected by the scale applied below, so re-varying stays stable.
  const body = mesh.getObjectByName("office-body");
  if (
    !(body instanceof THREE.Mesh) ||
    !(body.geometry instanceof THREE.BoxGeometry)
  ) {
    return mesh;
  }
  const { width, depth, height: baseHeight } = body.geometry.parameters;

  // Floor count: vary between 2 and 6 floors.
  const floors = 2 + ((h >>> 8) % 5);
  const newHeight = floors * FLOOR_HEIGHT;

  // Rescale the body vertically and re-center it on the ground.
  body.scale.y = newHeight / baseHeight;
  body.position.y = newHeight / 2;

  // Roof slab and parapet sit on top of the new body height.
  const roof = mesh.getObjectByName("office-roof");
  if (roof) {
    roof.position.y = newHeight + ROOF_SLAB_THICKNESS / 2;
  }
  const parapet = mesh.getObjectByName("office-parapet");
  if (parapet) {
    parapet.position.y = newHeight + ROOF_SLAB_THICKNESS;
  }

  // Window pattern: vary the column count and rebuild the grid so rows
  // match the new floor count.
  const columns = 2 + ((h >>> 12) % 4);
  const oldWindows = mesh.getObjectByName("office-windows");
  if (oldWindows) {
    mesh.remove(oldWindows);
  }
  mesh.add(createWindowGrid(width, depth, floors, columns));

  // Signage: shift hue within the warm range, or remove the band entirely.
  const sign = mesh.getObjectByName("office-sign");
  if (
    sign instanceof THREE.Mesh &&
    sign.material instanceof THREE.MeshStandardMaterial
  ) {
    if ((h >>> 24) % 4 === 0) {
      mesh.remove(sign);
    } else {
      const baseHue = 0.034; // Warm amber hue of ACCENT_SIGN.
      const hueShift = ((h >>> 20) % 10) / 100; // 0.00 to 0.09
      sign.material = sign.material.clone();
      sign.material.color.setHSL((baseHue + hueShift) % 1.0, 0.85, 0.6);
    }
  }

  // Accent pass: rooftop plant and a subtle facade tone derive from a
  // secondary stream. Remove-then-rebuild keeps repeated variation stable.
  const accent = stream(seed, 5);
  removeByPrefix(mesh, "office-clutter");

  const bodyMaterial = body.material;
  if (
    bodyMaterial instanceof THREE.MeshStandardMaterial &&
    body.userData["office-toned"] !== true
  ) {
    // Tone shift of a few percent lightness: neighbours differ without
    // leaving the warm cream palette band. The userData flag keeps a
    // second variation pass from compounding the shift.
    const varied = bodyMaterial.clone();
    const hsl = { h: 0, s: 0, l: 0 };
    varied.color.getHSL(hsl);
    varied.color.setHSL(
      hsl.h,
      hsl.s,
      Math.min(1, Math.max(0, hsl.l + (((accent >>> 16) % 7) - 3) * 0.012))
    );
    body.material = varied;
    body.userData["office-toned"] = true;
  }

  const roofNode = mesh.getObjectByName("office-roof");
  if (roofNode) {
    // Roof-local coordinates: the slab is centred on its mesh origin, so
    // its top face sits half a thickness up.
    const roofTopY = ROOF_SLAB_THICKNESS / 2;
    const slots: Array<[number, number]> = [
      [-width * 0.28, -depth * 0.2],
      [width * 0.24, -depth * 0.12],
      [-width * 0.05, depth * 0.22],
      [width * 0.3, depth * 0.2],
    ];

    const unitCount = 1 + ((accent >>> 2) % 2);
    for (let i = 0; i < unitCount; i++) {
      const [x, z] = slots[i];
      const unit = createAcUnit(`office-clutter-ac-${i}`);
      unit.position.set(x, roofTopY, z);
      roofNode.add(unit);
    }

    if ((accent >>> 4) & 1) {
      const tank = createWaterTank("office-clutter-tank");
      tank.position.set(slots[2][0] * 0.6, roofTopY, -depth * 0.24);
      roofNode.add(tank);
    }
    if ((accent >>> 5) & 1) {
      const antenna = createAntenna("office-clutter-antenna");
      antenna.position.set(width * 0.34, roofTopY, -depth * 0.3);
      roofNode.add(antenna);
    }
    const panelCount = (accent >>> 6) & 1 ? 2 : 0;
    for (let i = 0; i < panelCount; i++) {
      const array = createSolarArray(`office-clutter-solar-${i}`);
      array.position.set(
        -width * 0.24 + i * width * 0.34,
        roofTopY,
        depth * 0.16
      );
      roofNode.add(array);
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
