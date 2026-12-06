import * as THREE from "three";

/**
 * Sets up scene lighting: ambient, hemisphere, and directional (with shadows).
 *
 * Returns the directional light so that shadows.ts can configure its shadow
 * camera frustum.
 */
export function setupLighting(scene: THREE.Scene): THREE.DirectionalLight {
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

  return directional;
}
