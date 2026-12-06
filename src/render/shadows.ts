import * as THREE from "three";

/**
 * Configures shadow maps on the renderer and the directional light's shadow
 * camera frustum to cover the scene extent.
 *
 * Call after setupLighting() so the directional light is available.
 */
export function configureShadows(
  renderer: THREE.WebGLRenderer,
  directionalLight: THREE.DirectionalLight
): void {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const shadow = directionalLight.shadow;
  shadow.mapSize.width = 2048;
  shadow.mapSize.height = 2048;
  shadow.bias = -0.0005;
  shadow.normalBias = 0.02;

  // Frustum sized to cover the ground plane (100x100 centered at origin).
  const frustumSize = 60;
  shadow.camera.left = -frustumSize;
  shadow.camera.right = frustumSize;
  shadow.camera.top = frustumSize;
  shadow.camera.bottom = -frustumSize;
  shadow.camera.near = 0.5;
  shadow.camera.far = 150;
  shadow.camera.updateProjectionMatrix();
}
