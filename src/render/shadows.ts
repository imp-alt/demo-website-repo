import * as THREE from "three";

/**
 * Configures shadow maps on the renderer and the directional light's shadow
 * camera frustum to cover the scene extent.
 *
 * Call after setupLighting() so the directional light is available.
 *
 * @param renderer - The WebGL renderer whose shadow map is configured.
 * @param directionalLight - The sun light whose shadow camera is fitted.
 * @param groundSize - Side length of the covered ground plane, in world
 *   units; the frustum spans half of it plus a margin so shadows reach the
 *   whole city instead of only its centre.
 */
export function configureShadows(
  renderer: THREE.WebGLRenderer,
  directionalLight: THREE.DirectionalLight,
  groundSize = 100
): void {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const shadow = directionalLight.shadow;
  shadow.mapSize.width = 2048;
  shadow.mapSize.height = 2048;
  shadow.bias = -0.0005;
  shadow.normalBias = 0.02;

  // Frustum sized to cover the ground plane, with margin for jittered
  // layouts that extend slightly past the nominal map edge.
  const frustumSize = groundSize / 2 + 20;
  shadow.camera.left = -frustumSize;
  shadow.camera.right = frustumSize;
  shadow.camera.top = frustumSize;
  shadow.camera.bottom = -frustumSize;
  shadow.camera.near = 0.5;
  // Far must reach past the far corner of the city from the light's
  // position, however high the sun sits in its arc.
  shadow.camera.far = groundSize * 2 + 300;
  shadow.camera.updateProjectionMatrix();
}
