import * as THREE from "three";

/** The three scene lights the day/night system modulates. */
export interface SceneLights {
  readonly ambient: THREE.AmbientLight;
  readonly hemi: THREE.HemisphereLight;
  readonly directional: THREE.DirectionalLight;
}

/**
 * Sets up scene lighting: ambient, hemisphere, and directional (with shadows).
 *
 * Returns the light bundle so the day/night system can modulate all three;
 * shadows.ts configures the directional light's shadow camera frustum.
 */
export function setupLighting(scene: THREE.Scene): SceneLights {
  // Ambient light for baseline visibility.
  const ambient = new THREE.AmbientLight(0xffffff, 0.4);
  scene.add(ambient);

  // Hemisphere light for sky/ground color bounce.
  const hemi = new THREE.HemisphereLight(0x87ceeb, 0x3d6b35, 0.3);
  hemi.position.set(0, 50, 0);
  scene.add(hemi);

  // Directional light (sun) — primary shadow caster.
  const directional = new THREE.DirectionalLight(0xffffff, 1.0);
  directional.position.set(30, 40, 20);
  directional.castShadow = true;
  scene.add(directional);

  return { ambient, hemi, directional };
}
