/**
 * Standalone low-poly humanoid citizen mesh.
 *
 * Assembles one person from the shared geometries in `citizen-body.ts` —
 * head, torso, two arms, two legs — grouped under an Object3D whose origin
 * sits at the FEET. Grounding therefore works with the existing terrain
 * height sampling unchanged: place the group at the surface point and every
 * part stands above it correctly. Proportions and colour blocks come from
 * the citizen's deterministic appearance archetype.
 *
 * The crowd renderer (`crowd.ts`) draws the same parts through instanced
 * batches with animated limbs; this standalone form serves single-citizen
 * scenes and callers that want one plain object per citizen.
 */

import * as THREE from "three";
import type { Citizen } from "../core/types/index.js";
import { resolveCitizenAppearance } from "./citizen-appearance.js";
import {
  CITIZEN_BODY_DIMENSIONS as DIM,
  CITIZEN_BODY_PARTS,
  getCitizenPartColor,
  getCitizenPartGeometry,
  type CitizenBodyPart,
} from "./citizen-body.js";
import type { ElevationSampler } from "./citizen-movement.js";

const MATERIAL_OPTIONS = {
  roughness: 0.7,
  metalness: 0.0,
} as const;

/** Standing (unscaled-adult) joint placements for the neutral pose. */
const NEUTRAL_PART_POSITIONS: Record<CitizenBodyPart, THREE.Vector3Tuple> = {
  legLeft: [-DIM.hipHalfSpacing, DIM.legHeight, 0],
  legRight: [DIM.hipHalfSpacing, DIM.legHeight, 0],
  armLeft: [-DIM.shoulderHalfSpacing, DIM.shoulderY, 0],
  armRight: [DIM.shoulderHalfSpacing, DIM.shoulderY, 0],
  torso: [0, DIM.legHeight, 0],
  head: [0, DIM.headBaseY, 0],
};

/**
 * Creates a low-poly humanoid group for the given citizen.
 *
 * The group's origin rests on the supporting surface: at the citizen's
 * world position with the terrain lift applied when an `elevationAt` sampler
 * is given (simulation positions carry no terrain elevation, matching the
 * flat-ground datum otherwise). Every part casts shadows; the archetype's
 * build and stature scales shape the silhouette.
 *
 * @returns A group whose local origin is at the citizen's feet.
 */
export function createCitizenMesh(
  citizen: Citizen,
  elevationAt?: ElevationSampler
): THREE.Group {
  const archetype = resolveCitizenAppearance(citizen);
  const group = new THREE.Group();
  group.name = `citizen:${citizen.id}`;
  group.scale.set(
    archetype.buildScale,
    archetype.heightScale,
    archetype.buildScale
  );

  for (const part of CITIZEN_BODY_PARTS) {
    const mesh = new THREE.Mesh(
      getCitizenPartGeometry(part),
      new THREE.MeshStandardMaterial({
        ...MATERIAL_OPTIONS,
        color: getCitizenPartColor(part, archetype),
      })
    );
    mesh.name = `citizen-part:${part}`;
    mesh.position.fromArray(NEUTRAL_PART_POSITIONS[part]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const lift = elevationAt?.(citizen.position.x, citizen.position.z) ?? 0;
  group.position.set(
    citizen.position.x,
    citizen.position.y + lift,
    citizen.position.z
  );

  return group;
}
