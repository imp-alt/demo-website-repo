import * as THREE from "three";
import { setupLighting, type SceneLights } from "./lighting.js";
import { configureShadows } from "./shadows.js";
import { createCitizenMesh } from "./citizen.js";
import { varyAppearance } from "./citizen-appearance.js";
import { createReferenceAsset } from "./reference-asset.js";
import type { Citizen } from "../core/types/index.js";

/**
 * Creates the Three.js scene for the city foundation.
 *
 * The scene contains:
 * - A ground plane (large flat box at y = 0) that receives shadows.
 * - Two building meshes (simple boxes) that cast shadows.
 * - One citizen mesh (low-poly capsule) that casts shadows.
 * - Lighting (ambient + hemisphere + directional with shadows).
 * - A reference asset (low-poly house) demonstrating the art direction.
 * - A camera positioned to view the scene.
 */
export interface SceneObjects {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly citizenMesh: THREE.Mesh;
  readonly buildingAMesh: THREE.Mesh;
  readonly buildingBMesh: THREE.Mesh;
  readonly referenceAsset: THREE.Group;
  /** The scene lights, modulated per frame by the day/night system. */
  readonly lights: SceneLights;
}

/** Placeholder ground color until M1.1 palette is merged. */
const GROUND_COLOR = 0x4a7c4f;

/** Placeholder building colors until M1.1 palette is merged. */
const BUILDING_A_COLOR = 0xd4735e;
const BUILDING_B_COLOR = 0x5b8fa8;

export function createScene(
  renderer: THREE.WebGLRenderer,
  citizen?: Citizen,
  /** Side length of the ground plane; generated cities pass their extent. */
  groundExtent = 100
): SceneObjects {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb); // Sky blue

  // Camera positioned to view the buildings, citizen, and reference asset.
  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.1,
    500
  );
  camera.position.set(20, 12, 25);
  camera.lookAt(15, 2, 10);

  // Ground plane: a large flat box at y = 0.
  const groundGeometry = new THREE.BoxGeometry(groundExtent, 0.1, groundExtent);
  const groundMaterial = new THREE.MeshStandardMaterial({
    color: GROUND_COLOR,
    roughness: 0.9,
    metalness: 0.0,
  });
  const ground = new THREE.Mesh(groundGeometry, groundMaterial);
  ground.position.set(0, -0.05, 0);
  ground.receiveShadow = true;
  scene.add(ground);

  // Building A at (0, 5, 0), 10x10x10 box.
  const buildingAGeometry = new THREE.BoxGeometry(10, 10, 10);
  const buildingAMaterial = new THREE.MeshStandardMaterial({
    color: BUILDING_A_COLOR,
    roughness: 0.7,
    metalness: 0.1,
  });
  const buildingAMesh = new THREE.Mesh(buildingAGeometry, buildingAMaterial);
  buildingAMesh.position.set(0, 5, 0);
  buildingAMesh.castShadow = true;
  buildingAMesh.receiveShadow = true;
  scene.add(buildingAMesh);

  // Building B at (0, 5, 20), 10x10x10 box.
  const buildingBGeometry = new THREE.BoxGeometry(10, 10, 10);
  const buildingBMaterial = new THREE.MeshStandardMaterial({
    color: BUILDING_B_COLOR,
    roughness: 0.7,
    metalness: 0.1,
  });
  const buildingBMesh = new THREE.Mesh(buildingBGeometry, buildingBMaterial);
  buildingBMesh.position.set(0, 5, 20);
  buildingBMesh.castShadow = true;
  buildingBMesh.receiveShadow = true;
  scene.add(buildingBMesh);

  // Citizen mesh: low-poly capsule with seed-based appearance variation.
  let citizenMesh: THREE.Mesh;
  if (citizen) {
    citizenMesh = createCitizenMesh(citizen);
    const seed =
      (citizen as { identity?: { appearanceSeed: number } }).identity
        ?.appearanceSeed ?? 0;
    varyAppearance(citizenMesh, seed);
  } else {
    // Fallback placeholder if no citizen is provided.
    const geometry = new THREE.CapsuleGeometry(0.3, 1.0, 4, 2);
    const material = new THREE.MeshStandardMaterial({
      color: 0xf5c842,
      roughness: 0.6,
      metalness: 0.0,
    });
    citizenMesh = new THREE.Mesh(geometry, material);
    citizenMesh.position.set(0, 0.8, 5);
    citizenMesh.castShadow = true;
  }
  scene.add(citizenMesh);

  // Lighting setup.
  const lights = setupLighting(scene);

  // Shadow configuration.
  configureShadows(renderer, lights.directional);

  // Reference asset: low-poly house at x=15, z=10 (visible from camera).
  const referenceAsset = createReferenceAsset();
  referenceAsset.position.set(15, 0, 10);
  scene.add(referenceAsset);

  return {
    scene,
    camera,
    citizenMesh,
    buildingAMesh,
    buildingBMesh,
    referenceAsset,
    lights,
  };
}
