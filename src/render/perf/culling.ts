import * as THREE from "three";
import type { Position } from "../../core/types/index.js";

/**
 * Filters world positions against a camera's view frustum.
 *
 * The culler caches one Frustum per `update`; refresh it once per frame
 * after the camera moves — `update` composes projection × view itself, so
 * callers never touch matrices by hand. Bounds are treated conservatively:
 * a point or sphere counts as visible when it touches the frustum, so
 * anything partially on screen survives the filter.
 */
export class FrustumCuller {
  private readonly frustum = new THREE.Frustum();
  private readonly viewProjection = new THREE.Matrix4();
  private readonly scratchPoint = new THREE.Vector3();
  private readonly scratchSphere = new THREE.Sphere();

  /** Rebuilds the cached frustum from the camera's current matrices. */
  update(camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    this.viewProjection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse
    );
    this.frustum.setFromProjectionMatrix(this.viewProjection);
  }

  /** True when the point lies inside (or on) the frustum. */
  isVisible(point: Position): boolean {
    this.scratchPoint.set(point.x, point.y, point.z);
    return this.frustum.containsPoint(this.scratchPoint);
  }

  /** True when the sphere touches the frustum; negative radii count as 0. */
  isSphereVisible(center: Position, radius: number): boolean {
    this.scratchSphere.center.set(center.x, center.y, center.z);
    this.scratchSphere.radius = Math.max(0, radius);
    return this.frustum.intersectsSphere(this.scratchSphere);
  }

  /**
   * Keeps the items whose bounding sphere is visible, in input order.
   * `centerOf` is required; `radiusOf` defaults to a point bound (0).
   */
  filter<T>(
    items: Iterable<T>,
    centerOf: (item: T) => Position,
    radiusOf?: (item: T) => number
  ): T[] {
    const visible: T[] = [];
    for (const item of items) {
      const center = centerOf(item);
      const radius = radiusOf?.(item) ?? 0;
      if (this.isSphereVisible(center, radius)) {
        visible.push(item);
      }
    }
    return visible;
  }
}
