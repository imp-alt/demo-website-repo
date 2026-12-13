import * as THREE from "three";
import type { Citizen } from "../core/types/index.js";
import {
  CITIZEN_MESH_GROUND_OFFSET,
  type ElevationSampler,
} from "./citizen-movement.js";

/**
 * Creates a low-poly citizen mesh (capsule body) for the given citizen.
 *
 * The mesh is a capsule geometry positioned at the citizen's world position
 * with a vertical offset so the bottom sits on the supporting surface. When
 * an `elevationAt` sampler is given the capsule rests on the terrain surface
 * under the citizen's XZ; otherwise it uses the flat-ground datum (simulation
 * positions carry no terrain elevation). The mesh casts shadows.
 */
export function createCitizenMesh(
  citizen: Citizen,
  elevationAt?: ElevationSampler
): THREE.Mesh {
  // Capsule geometry: radius 0.3, height 1.0 (body), 4 radial segments,
  // 2 height segments — low-poly look.
  const geometry = new THREE.CapsuleGeometry(0.3, 1.0, 4, 2);
  const material = new THREE.MeshStandardMaterial({
    color: 0xf5c842,
    roughness: 0.6,
    metalness: 0.0,
  });

  const mesh = new THREE.Mesh(geometry, material);

  // Position at citizen's world position, offset upward so the capsule
  // bottom rests on the surface. Capsule total height = height + 2*radius = 1.6,
  // so center is CITIZEN_MESH_GROUND_OFFSET above the surface.
  const lift = elevationAt?.(citizen.position.x, citizen.position.z) ?? 0;
  mesh.position.set(
    citizen.position.x,
    citizen.position.y + CITIZEN_MESH_GROUND_OFFSET + lift,
    citizen.position.z
  );

  mesh.castShadow = true;
  mesh.receiveShadow = true;

  return mesh;
}
