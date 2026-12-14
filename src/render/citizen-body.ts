/**
 * Shared low-poly humanoid body for citizens.
 *
 * One set of part geometries backs every citizen: six instanced batches
 * (two legs, two arms, torso, head) each draw a shared geometry with
 * per-instance matrices, colours, and limb swings. The parts are plain
 * boxes and a faceted sphere — no skeletal rig, no external assets — but
 * assembled at human proportions so the silhouette reads as a person at
 * default zoom.
 *
 * Geometry contract: every part geometry's local origin sits at its joint
 * pivot — legs and arms at the top edge (so an X rotation swings the limb
 * about the hip/shoulder while the geometry hangs below), torso and head at
 * their base — which lets instance matrices place joints directly and
 * scale parts about the pivot without shear. The full assembly stands on
 * the y=0 plane: a citizen's root matrix origin is at the FEET, so the
 * existing terrain-height grounding works unchanged.
 */

import * as THREE from "three";
import type { CitizenArchetype } from "./citizen-appearance.js";

/** Instanced body-part names; the renderer keeps one batch per part. */
export const CITIZEN_BODY_PARTS = [
  "legLeft",
  "legRight",
  "armLeft",
  "armRight",
  "torso",
  "head",
] as const;

export type CitizenBodyPart = (typeof CITIZEN_BODY_PARTS)[number];

/**
 * Adult-baseline body dimensions in world units, feet origin, +Y up.
 * Standing height is headBaseY + 2 * headRadius = 1.86; archetype height
 * scales bring adults into the ~1.7–1.9 band (children are deliberately
 * shorter). Head diameter is 0.3 and the torso is 0.8 tall.
 */
export const CITIZEN_BODY_DIMENSIONS = {
  legHeight: 0.85,
  legWidth: 0.16,
  legDepth: 0.18,
  /** Half the distance between the two hip joints. */
  hipHalfSpacing: 0.11,
  torsoHeight: 0.8,
  torsoWidth: 0.44,
  torsoDepth: 0.24,
  /** Shoulder-joint height above the feet. */
  shoulderY: 1.55,
  armLength: 0.62,
  armWidth: 0.12,
  armDepth: 0.14,
  /** Half the distance between the two shoulder joints. */
  shoulderHalfSpacing: 0.28,
  headRadius: 0.15,
  /** Neck-base height: the head sphere sits just above the torso top. */
  headBaseY: 1.56,
} as const;

/** Standing height above the feet for the unscaled adult baseline. */
export const CITIZEN_ADULT_HEIGHT =
  CITIZEN_BODY_DIMENSIONS.headBaseY + CITIZEN_BODY_DIMENSIONS.headRadius * 2;

const DIM = CITIZEN_BODY_DIMENSIONS;

/** Limb box whose pivot (top edge) sits at the local origin, hanging down. */
function makeLimbGeometry(
  width: number,
  length: number,
  depth: number
): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(width, length, depth);
  geometry.translate(0, -length / 2, 0);
  return geometry;
}

/** Torso box with its pivot at the waist (base at the local origin). */
function makeTorsoGeometry(): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(
    DIM.torsoWidth,
    DIM.torsoHeight,
    DIM.torsoDepth
  );
  geometry.translate(0, DIM.torsoHeight / 2, 0);
  return geometry;
}

/** Faceted head sphere with its pivot at the neck base (bottom of sphere). */
function makeHeadGeometry(): THREE.SphereGeometry {
  const geometry = new THREE.SphereGeometry(DIM.headRadius, 6, 4);
  geometry.translate(0, DIM.headRadius, 0);
  return geometry;
}

/**
 * The four shared geometries behind every citizen body (legs and arms each
 * back two instanced sides). Created once per module load and reused by
 * both the instanced crowd renderer and standalone citizen meshes; callers
 * must not mutate them.
 */
export interface CitizenBodyGeometries {
  readonly leg: THREE.BufferGeometry;
  readonly arm: THREE.BufferGeometry;
  readonly torso: THREE.BufferGeometry;
  readonly head: THREE.BufferGeometry;
}

let cachedGeometries: CitizenBodyGeometries | null = null;

/** Lazily builds (once) and returns the shared citizen body geometries. */
export function getCitizenBodyGeometries(): CitizenBodyGeometries {
  if (cachedGeometries === null) {
    cachedGeometries = {
      leg: makeLimbGeometry(DIM.legWidth, DIM.legHeight, DIM.legDepth),
      arm: makeLimbGeometry(DIM.armWidth, DIM.armLength, DIM.armDepth),
      torso: makeTorsoGeometry(),
      head: makeHeadGeometry(),
    };
  }
  return cachedGeometries;
}

/** Shared geometry drawn for one instanced body part. */
export function getCitizenPartGeometry(
  part: CitizenBodyPart
): THREE.BufferGeometry {
  const geometries = getCitizenBodyGeometries();
  switch (part) {
    case "legLeft":
    case "legRight":
      return geometries.leg;
    case "armLeft":
    case "armRight":
      return geometries.arm;
    case "torso":
      return geometries.torso;
    case "head":
      return geometries.head;
  }
}

/** Archetype colour for one body part (colour blocking, no textures). */
export function getCitizenPartColor(
  part: CitizenBodyPart,
  archetype: CitizenArchetype
): number {
  switch (part) {
    case "head":
      return archetype.skinColor;
    case "torso":
    case "armLeft":
    case "armRight":
      return archetype.shirtColor;
    case "legLeft":
    case "legRight":
      return archetype.pantsColor;
  }
}

/** Triangle count of one BufferGeometry (indexed or non-indexed). */
export function countTriangles(geometry: THREE.BufferGeometry): number {
  if (geometry.index !== null) {
    return geometry.index.count / 3;
  }
  return geometry.attributes.position.count / 3;
}

/**
 * Triangles drawn for ONE citizen: six part instances over the shared
 * geometries — two legs, two arms, and a torso (boxes, 12 tris each) plus
 * a faceted sphere head. Well under the 200-triangle per-citizen budget;
 * the geometries themselves are shared across the whole crowd.
 */
export function countCitizenTriangles(): number {
  const geometries = getCitizenBodyGeometries();
  return (
    2 * countTriangles(geometries.leg) +
    2 * countTriangles(geometries.arm) +
    countTriangles(geometries.torso) +
    countTriangles(geometries.head)
  );
}
