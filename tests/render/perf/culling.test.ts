import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { FrustumCuller } from "../../../src/render/perf/culling.js";

/** Camera at +Z looking toward the origin; near 0.1, far 100, fov 60. */
function makeCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  return camera;
}

describe("FrustumCuller", () => {
  it("sees points in front of the camera and misses points behind it", () => {
    const culler = new FrustumCuller();
    culler.update(makeCamera());

    expect(culler.isVisible({ x: 0, y: 0, z: 0 })).toBe(true);
    expect(culler.isVisible({ x: 0, y: 0, z: 4 })).toBe(true);
    // Behind the camera, even close by: the view direction is -Z here.
    expect(culler.isVisible({ x: 0, y: 0, z: 6 })).toBe(false);
    expect(culler.isVisible({ x: 0, y: 0, z: 50 })).toBe(false);
  });

  it("drops points beyond the far plane", () => {
    const culler = new FrustumCuller();
    culler.update(makeCamera());
    // 150 units in front is well past the far plane of 100.
    expect(culler.isVisible({ x: 0, y: 0, z: -150 })).toBe(false);
  });

  it("keeps spheres that only graze the frustum", () => {
    const culler = new FrustumCuller();
    culler.update(makeCamera());
    // A sphere centred just outside the left edge but wide enough to reach
    // inside still counts as visible.
    expect(culler.isSphereVisible({ x: -30, y: 0, z: -20 }, 25)).toBe(true);
    expect(culler.isSphereVisible({ x: -60, y: 0, z: -20 }, 1)).toBe(false);
    // Negative radii behave like point bounds.
    expect(culler.isSphereVisible({ x: 0, y: 0, z: 0 }, -2)).toBe(true);
  });

  it("follows a rotated camera", () => {
    const culler = new FrustumCuller();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(10, 0, 0);
    camera.lookAt(0, 0, 0);
    culler.update(camera);

    // Looking down -X now: the origin and points further along -X are in
    // view, while anything behind the camera at +X is not.
    expect(culler.isVisible({ x: 0, y: 0, z: 0 })).toBe(true);
    expect(culler.isVisible({ x: -20, y: 0, z: 0 })).toBe(true);
    expect(culler.isVisible({ x: 15, y: 0, z: 0 })).toBe(false);
  });

  it("filters item lists in input order using per-item bounds", () => {
    const culler = new FrustumCuller();
    culler.update(makeCamera());
    const items = [
      { id: "near", position: { x: 0, y: 0, z: 0 }, radius: 0.5 },
      { id: "behind", position: { x: 0, y: 0, z: 8 }, radius: 0.5 },
      { id: "side", position: { x: 1, y: 0, z: -1 }, radius: 0.5 },
    ];
    const visible = culler.filter(
      items,
      (item) => item.position,
      (item) => item.radius
    );
    expect(visible.map((item) => item.id)).toEqual(["near", "side"]);
  });

  it("treats a missing radius function as point bounds", () => {
    const culler = new FrustumCuller();
    culler.update(makeCamera());
    const visible = culler.filter(
      [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: 9 },
      ],
      (p) => p
    );
    expect(visible).toEqual([{ x: 0, y: 0, z: 0 }]);
  });
});
