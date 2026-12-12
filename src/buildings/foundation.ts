import * as THREE from "three";
import { footprintBox } from "../world/generation/placement.js";
import type { BuildingPlacement } from "../world/generation/types.js";

/**
 * Depth the foundation plinth sinks below the lowest terrain sample under a
 * footprint. The lift sits the building base at that lowest sample, so this
 * constant alone guarantees the plinth reaches below grade everywhere, on
 * flat ground and on slopes alike.
 */
export const FOUNDATION_SINK_DEPTH = 1.2;

/** How far the plinth top rises above the building base (local y = 0). */
const PLINTH_TOP_LIP = 0.15;

/** Extra width the plinth carries beyond the sampled footprint box. */
const PLINTH_MARGIN = 0.4;

/** One shared matte-concrete material for every foundation plinth. */
const plinthMaterial = new THREE.MeshStandardMaterial({
  color: 0x9b948a,
  roughness: 0.95,
  metalness: 0.0,
});

/** The grounding result for one placement: where it lifts to, plus its plinth. */
export interface BuildingGrounding {
  /** World Y for the building group; the lowest sampled terrain height. */
  readonly liftY: number;
  /** Foundation plinth in placement-local coordinates (group origin = anchor). */
  readonly plinth: THREE.Mesh;
}

/**
 * Samples the placement's world footprint at its four corners and four edge
 * midpoints, lifts the building to the lowest sample, and builds a foundation
 * plinth spanning from just above the base down past every sample point.
 *
 * Lifting to the minimum means no footprint corner can float above terrain:
 * corners lower than the rest define the lift, higher corners press their
 * wall into the hillside, and the plinth closes the downhill gap with
 * visible below-grade geometry instead of an empty box. On flat ground every
 * sample agrees, the lift matches the old single-point behaviour, and the
 * plinth stays buried beneath a thin lip.
 *
 * Deterministic: the samples are fixed offsets from the placement and
 * `heightAt` is a pure function of position, so the same seed always grounds
 * identically.
 */
export function groundPlacement(
  placement: BuildingPlacement,
  heightAt: (x: number, z: number) => number
): BuildingGrounding {
  const { position, type, orientation } = placement;
  const box = footprintBox(position, type, orientation);
  const halfWidth = (box.maxX - box.minX) / 2;
  const halfDepth = (box.maxZ - box.minZ) / 2;

  // Four corners plus four edge midpoints: eight fixed samples covering the
  // whole footprint perimeter, independent of kind or size.
  const xs = [box.minX, position.x, box.maxX];
  const zs = [box.minZ, position.z, box.maxZ];
  let liftY = Number.POSITIVE_INFINITY;
  for (const x of xs) {
    for (const z of zs) {
      liftY = Math.min(liftY, heightAt(x, z));
    }
  }

  const plinthHeight = FOUNDATION_SINK_DEPTH + PLINTH_TOP_LIP;
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(
      halfWidth * 2 + PLINTH_MARGIN * 2,
      plinthHeight,
      halfDepth * 2 + PLINTH_MARGIN * 2
    ),
    plinthMaterial
  );
  plinth.name = "foundation-plinth";
  plinth.position.set(0, (PLINTH_TOP_LIP - FOUNDATION_SINK_DEPTH) / 2, 0);
  plinth.castShadow = false;
  plinth.receiveShadow = true;
  return { liftY, plinth };
}
