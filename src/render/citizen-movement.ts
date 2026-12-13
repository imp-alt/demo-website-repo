import type { Citizen } from "../core/types/index.js";
import type * as THREE from "three";

/** Samples the terrain surface height at a world XZ position. */
export type ElevationSampler = (x: number, z: number) => number;

/** Capsule-center offset above the surface so the mesh bottom rests on it. */
export const CITIZEN_MESH_GROUND_OFFSET = 0.8;

/**
 * Synchronizes a citizen mesh position with the citizen's logical position.
 *
 * Applies the same vertical offset convention used by createCitizenMesh:
 * the capsule center sits {@link CITIZEN_MESH_GROUND_OFFSET} units above the
 * supporting surface so the bottom rests on it.
 *
 * Vertical datum invariant: without an `elevationAt` sampler the placement
 * uses the flat-ground datum of simulation positions, which carry no terrain
 * elevation. Terrain-following callers pass `elevationAt`, sampled fresh at
 * the citizen's current XZ on every sync, so the mesh rest height tracks the
 * visible surface instead of a stale or single-point sample; the sim y is
 * never added on top of a terrain sample (that would double-count it).
 */
export function syncCitizenMesh(
  citizen: Citizen,
  mesh: THREE.Mesh,
  elevationAt?: ElevationSampler
): void {
  const lift = elevationAt?.(citizen.position.x, citizen.position.z) ?? 0;
  mesh.position.set(
    citizen.position.x,
    citizen.position.y + CITIZEN_MESH_GROUND_OFFSET + lift,
    citizen.position.z
  );
}
