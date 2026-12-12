import * as THREE from "three";
import { setupLighting, type SceneLights } from "./lighting.js";
import { configureShadows } from "./shadows.js";

/**
 * Creates the Three.js scene scaffolding shared by every world: sky,
 * ground plane, lighting, and shadow configuration.
 *
 * The scene owns no simulation entities — worlds add their own buildings,
 * citizens, roads, and furniture on top of what is returned here, so the
 * same scaffolding serves both the reference slice and full cities.
 */
export interface SceneObjects {
  readonly scene: THREE.Scene;
  /** The scene lights, modulated per frame by the day/night system. */
  readonly lights: SceneLights;
}

/** Options for the scene scaffolding. */
export interface SceneOptions {
  /** Side length of the square ground plane, in world units. */
  readonly groundSize?: number;
  /**
   * Draw the flat ground box at y = 0. Callers that supply their own terrain
   * surface turn this off: two coplanar ground planes z-fight, so exactly one
   * of them may exist per scene.
   */
  readonly includeGroundBox?: boolean;
}

/** Ground color until M1.1 palette covers terrain. */
const GROUND_COLOR = 0x4a7c4f;

/** Default ground extent matching the reference slice world. */
const DEFAULT_GROUND_SIZE = 100;

export function createScene(
  renderer: THREE.WebGLRenderer,
  options: SceneOptions = {}
): SceneObjects {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb); // Sky blue

  // Ground plane: a large flat box at y = 0, centred on the origin so any
  // world built around the origin sits on it. Terrain-provided scenes skip
  // it; their mesh is the ground.
  const groundSize = options.groundSize ?? DEFAULT_GROUND_SIZE;
  if (options.includeGroundBox ?? true) {
    const groundGeometry = new THREE.BoxGeometry(groundSize, 0.1, groundSize);
    const groundMaterial = new THREE.MeshStandardMaterial({
      color: GROUND_COLOR,
      roughness: 0.9,
      metalness: 0.0,
    });
    const ground = new THREE.Mesh(groundGeometry, groundMaterial);
    ground.position.set(0, -0.05, 0);
    ground.receiveShadow = true;
    scene.add(ground);
  }

  // Lighting setup.
  const lights = setupLighting(scene);

  // Shadow configuration sized for the ground extent.
  configureShadows(renderer, lights.directional, groundSize);

  return { scene, lights };
}
