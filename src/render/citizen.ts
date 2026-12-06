import * as THREE from "three";
import type { Citizen } from "../core/types/index.js";

/**
 * Creates a low-poly citizen mesh (capsule body) for the given citizen.
 *
 * The mesh is a capsule geometry positioned at the citizen's world position
 * with a vertical offset so the bottom sits on the ground plane. The mesh
 * casts shadows.
 */
export function createCitizenMesh(citizen: Citizen): THREE.Mesh {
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
  // bottom rests on the ground. Capsule total height = height + 2*radius = 1.6,
  // so center is at 0.8 above ground.
  mesh.position.set(
    citizen.position.x,
    citizen.position.y + 0.8,
    citizen.position.z
  );

  mesh.castShadow = true;
  mesh.receiveShadow = true;

  return mesh;
}
