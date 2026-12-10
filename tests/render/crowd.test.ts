import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CitizenCrowdRenderer } from "../../src/render/crowd.js";
import { createCitizen } from "../../src/sim/citizen.js";
import type { Position } from "../../src/core/types/index.js";

/** A camera at the origin looking down -Z, with an updated projection. */
function makeCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
  camera.position.set(0, 0, 0);
  camera.lookAt(0, 0, -1);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

function citizenAt(id: string, position: Position) {
  return createCitizen(id, id, 7, position);
}

/** True when an instance matrix parks its entity at zero scale and origin.
 * Decompose cannot express this (three maps singular matrices to unit
 * scale), so the hidden state is checked on the raw elements. */
function isParkedHidden(matrix: THREE.Matrix4): boolean {
  const e = matrix.elements;
  return (
    e[0] === 0 &&
    e[5] === 0 &&
    e[10] === 0 && // no basis vectors
    e[12] === 0 &&
    e[13] === 0 &&
    e[14] === 0 // parked at the origin
  );
}

describe("CitizenCrowdRenderer", () => {
  it("places visible citizens and hides those outside the detail band", () => {
    const scene = new THREE.Scene();
    const near = citizenAt("near", { x: 0, y: 0, z: -10 });
    const far = citizenAt("far", { x: 0, y: 0, z: -200 });
    const behind = citizenAt("behind", { x: 0, y: 0, z: 10 });
    const renderer = new CitizenCrowdRenderer(scene, [near, far, behind]);
    expect(renderer.liveCount).toBe(3);

    const camera = makeCamera();
    renderer.update(camera, "full");

    // Every citizen keeps a batch slot; visibility lives in the matrices.
    const instanced = scene.children.find(
      (child) => child instanceof THREE.InstancedMesh
    ) as THREE.InstancedMesh;
    expect(instanced).toBeDefined();
    expect(instanced.count).toBe(3);

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const slotOf = (id: string): number => {
      // Dense slots follow registration order while nothing is removed.
      const ids = ["near", "far", "behind"];
      return ids.indexOf(id);
    };

    // Near and in front: drawn one capsule-height above the ground.
    instanced.getMatrixAt(slotOf("near"), matrix);
    matrix.decompose(position, quaternion, scale);
    expect(position.x).toBeCloseTo(0);
    expect(position.y).toBeCloseTo(0.8);
    expect(position.z).toBeCloseTo(-10);
    expect(scale.x).toBeCloseTo(1);

    // Beyond the 150-unit LOD band: parked at zero scale.
    instanced.getMatrixAt(slotOf("far"), matrix);
    expect(isParkedHidden(matrix)).toBe(true);

    // Behind the camera: frustum-culled to zero scale.
    instanced.getMatrixAt(slotOf("behind"), matrix);
    expect(isParkedHidden(matrix)).toBe(true);
  });

  it("hides everything beyond the minimal level's shorter band", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("mid", { x: 0, y: 0, z: -80 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();

    renderer.update(camera, "full");
    renderer.update(camera, "minimal");

    const instanced = scene.children.find(
      (child) => child instanceof THREE.InstancedMesh
    ) as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    instanced.getMatrixAt(0, matrix);
    // 80 units is inside the full band but outside the minimal band.
    expect(isParkedHidden(matrix)).toBe(true);
  });

  it("follows a citizen that walks between updates", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("walker", { x: 0, y: 0, z: -10 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();
    renderer.update(camera, "full");

    citizen.position = { x: 3, y: 0, z: -12 };
    renderer.update(camera, "full");

    const instanced = scene.children.find(
      (child) => child instanceof THREE.InstancedMesh
    ) as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    instanced.getMatrixAt(0, matrix);
    matrix.decompose(position, quaternion, scale);
    expect(position.x).toBeCloseTo(3);
    expect(position.z).toBeCloseTo(-12);
    expect(scale.x).toBeCloseTo(1);
  });
});
