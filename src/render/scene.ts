import * as THREE from "three";
import { createReferenceAsset } from "./reference-asset.js";

/**
 * Creates the Three.js scene for the reference slice.
 *
 * The scene contains:
 * - A ground plane (large flat box at y = 0).
 * - Two building meshes (simple boxes at the building positions).
 * - One citizen mesh (a sphere).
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
}

export function createScene(): SceneObjects {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb); // Sky blue

  // Camera positioned to view the buildings, citizen, and reference asset.
  const camera = new THREE.PerspectiveCamera(
    75,
    window.innerWidth / window.innerHeight,
    0.1,
    1000
  );
  camera.position.set(15, 8, 20);
  camera.lookAt(15, 2, 10);

  // Ground plane: a large flat box at y = 0.
  const groundGeometry = new THREE.BoxGeometry(100, 0.1, 100);
  const groundMaterial = new THREE.MeshBasicMaterial({ color: 0x228b22 });
  const ground = new THREE.Mesh(groundGeometry, groundMaterial);
  ground.position.set(0, -0.05, 10);
  scene.add(ground);

  // Building A at (0, 5, 0), 10x10x10 box.
  const buildingAGeometry = new THREE.BoxGeometry(10, 10, 10);
  const buildingAMaterial = new THREE.MeshBasicMaterial({ color: 0xff6b6b });
  const buildingAMesh = new THREE.Mesh(buildingAGeometry, buildingAMaterial);
  buildingAMesh.position.set(0, 5, 0);
  scene.add(buildingAMesh);

  // Building B at (0, 5, 20), 10x10x10 box.
  const buildingBGeometry = new THREE.BoxGeometry(10, 10, 10);
  const buildingBMaterial = new THREE.MeshBasicMaterial({ color: 0x4ecdc4 });
  const buildingBMesh = new THREE.Mesh(buildingBGeometry, buildingBMaterial);
  buildingBMesh.position.set(0, 5, 20);
  scene.add(buildingBMesh);

  // Citizen mesh: a sphere at the citizen's starting position.
  const citizenGeometry = new THREE.SphereGeometry(0.5, 16, 16);
  const citizenMaterial = new THREE.MeshBasicMaterial({ color: 0xffd93d });
  const citizenMesh = new THREE.Mesh(citizenGeometry, citizenMaterial);
  citizenMesh.position.set(0, 0.5, 5); // Start at building A's entry point
  scene.add(citizenMesh);

  // Ambient light for visibility.
  const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
  scene.add(ambientLight);

  // Directional light for shading.
  const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
  directionalLight.position.set(10, 20, 10);
  scene.add(directionalLight);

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
  };
}
