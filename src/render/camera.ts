import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

/**
 * Camera rig with orbit controls (mouse drag to rotate, scroll to zoom).
 *
 * Wraps a PerspectiveCamera with OrbitControls for smooth orbit/zoom
 * interaction. Provides update() for per-frame damping and dispose()
 * for cleanup.
 *
 * The defaults frame a whole generated city: the start view sees every
 * district from above, and the zoom range reaches from street level out
 * past the map edge.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;

  constructor(domElement: HTMLElement) {
    const aspect = window.innerWidth / window.innerHeight;
    // Far must cover the zoom-out distance plus the city's far corner.
    this.camera = new THREE.PerspectiveCamera(60, aspect, 0.1, 1500);

    // Default viewing angle: elevated over the origin, whole city in view.
    this.camera.position.set(110, 100, 140);

    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.target.set(0, 0, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 500;
    this.controls.maxPolarAngle = Math.PI / 2.1;
    this.controls.update();
  }

  /** Call each frame to apply damping and update the camera. */
  update(): void {
    this.controls.update();
  }

  /** Update aspect ratio on window resize. */
  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Remove event listeners and dispose of controls. */
  dispose(): void {
    this.controls.dispose();
  }
}
