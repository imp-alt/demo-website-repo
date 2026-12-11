import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  advanceCitizenPose,
  createCitizenPoseState,
  BOB_AMPLITUDE,
  FORWARD_LEAN,
  HEADING_MOVEMENT_EPSILON,
  STRIDE_CYCLE_WORLD_UNITS,
  STRIDE_PHASE_PER_UNIT,
  headingYaw,
} from "../../src/render/animation/index.js";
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

/** True when an instance matrix parks its entity at zero scale and origin. */
function isParkedHidden(matrix: THREE.Matrix4): boolean {
  const e = matrix.elements;
  return (
    e[0] === 0 &&
    e[5] === 0 &&
    e[10] === 0 &&
    e[12] === 0 &&
    e[13] === 0 &&
    e[14] === 0
  );
}

/** Element-wise comparison tolerant of the instance buffer's float32 storage. */
function matricesClose(a: THREE.Matrix4, b: THREE.Matrix4): boolean {
  for (let i = 0; i < 16; i++) {
    if (Math.abs(a.elements[i] - b.elements[i]) > 1e-5) {
      return false;
    }
  }
  return true;
}

describe("citizen pose maths", () => {
  it("advances the stride phase and faces the step direction while walking", () => {
    const state = createCitizenPoseState();
    // A quarter stride east: the documented cadence lifts the body to its
    // peak bob exactly there, and local +Z turns to face +X.
    const quarter = STRIDE_CYCLE_WORLD_UNITS / 4;
    const pose = advanceCitizenPose(state, quarter, 0);

    expect(pose.moving).toBe(true);
    expect(pose.yaw).toBeCloseTo(Math.PI / 2);
    expect(pose.lean).toBeCloseTo(FORWARD_LEAN);
    expect(pose.bobY).toBeCloseTo(BOB_AMPLITUDE);
    expect(state.phase).toBeCloseTo(quarter * STRIDE_PHASE_PER_UNIT);
  });

  it("settles to the neutral upright pose when the citizen stands still", () => {
    const state = createCitizenPoseState();
    advanceCitizenPose(state, 0.3, -0.4);

    const settled = advanceCitizenPose(state, 0, 0);
    expect(settled.moving).toBe(false);
    expect(settled.lean).toBe(0);
    expect(settled.bobY).toBe(0);
    // The heading acquired while walking is kept, not reset.
    expect(settled.yaw).toBeCloseTo(Math.atan2(0.3, -0.4));
  });

  it("freezes phase and heading while there is no movement", () => {
    const state = createCitizenPoseState();
    advanceCitizenPose(state, 0.5, 0);
    const frozenPhase = state.phase;
    const frozenYaw = state.yaw;

    for (let i = 0; i < 5; i++) {
      const pose = advanceCitizenPose(state, 0, 0);
      expect(pose.moving).toBe(false);
      expect(pose.bobY).toBe(0);
      expect(pose.yaw).toBe(frozenYaw);
    }
    expect(state.phase).toBe(frozenPhase);
  });

  it("suppresses lean and bob under reduced motion but keeps facing travel", () => {
    const state = createCitizenPoseState();
    const pose = advanceCitizenPose(state, 0.6, 0, false);

    expect(pose.moving).toBe(true);
    expect(pose.lean).toBe(0);
    expect(pose.bobY).toBe(0);
    expect(pose.yaw).toBeCloseTo(Math.PI / 2);
    // The cyclic phase never advances, so re-enabling motion resumes where
    // the citizen left off rather than jumping mid-stride.
    expect(state.phase).toBe(0);
  });
});

describe("vehicle heading", () => {
  it("returns the yaw of a rendered displacement", () => {
    const from: Position = { x: 2, y: 0, z: 5 };
    expect(headingYaw(from, { x: 2, y: 0, z: 8 })).toBeCloseTo(0);
    expect(headingYaw(from, { x: 5, y: 0, z: 5 })).toBeCloseTo(Math.PI / 2);
    expect(headingYaw(from, { x: 2, y: 0, z: 2 })).toBeCloseTo(Math.PI);
  });

  it("returns null below the movement epsilon so callers hold the heading", () => {
    const from: Position = { x: 0, y: 0, z: 0 };
    expect(headingYaw(from, { x: 0, y: 0, z: 0 })).toBeNull();
    expect(
      headingYaw(from, {
        x: HEADING_MOVEMENT_EPSILON / 2,
        y: 0,
        z: 0,
      })
    ).toBeNull();
  });
});

describe("crowd animation integration", () => {
  /** Reads slot 0's matrix out of the scene's instanced mesh. */
  function slotMatrix(scene: THREE.Scene): THREE.Matrix4 {
    const instanced = scene.children.find(
      (child) => child instanceof THREE.InstancedMesh
    ) as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    instanced.getMatrixAt(0, matrix);
    return matrix;
  }

  it("writes walking heading, lean, and bob into the instance matrix", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("walker", { x: 0, y: 0, z: -10 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();
    renderer.update(camera, "full");

    // One simulated step east of a quarter stride length.
    const quarter = STRIDE_CYCLE_WORLD_UNITS / 4;
    citizen.position = { x: quarter, y: 0, z: -10 };
    renderer.update(camera, "full");

    const expected = new THREE.Matrix4().compose(
      new THREE.Vector3(quarter, 0.8 + BOB_AMPLITUDE, -10),
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(FORWARD_LEAN, Math.PI / 2, 0, "XYZ")
      ),
      new THREE.Vector3(1, 1, 1)
    );
    expect(matricesClose(slotMatrix(scene), expected)).toBe(true);
  });

  it("emits one neutral settle write after motion stops, then goes quiet", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("stopper", { x: 0, y: 0, z: -10 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();
    renderer.update(camera, "full");

    citizen.position = { x: 0.5, y: 0, z: -10 };
    renderer.update(camera, "full");
    const walking = slotMatrix(scene);
    const pos = new THREE.Vector3();
    walking.decompose(pos, new THREE.Quaternion(), new THREE.Vector3());
    expect(pos.y).toBeGreaterThan(0.8);

    // Motion stops: the next sweep settles onto upright ground contact while
    // keeping the heading it stopped with.
    renderer.update(camera, "full");
    const settled = slotMatrix(scene);
    const expectedSettled = new THREE.Matrix4().compose(
      new THREE.Vector3(0.5, 0.8, -10),
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, Math.PI / 2, 0, "XYZ")
      ),
      new THREE.Vector3(1, 1, 1)
    );
    expect(matricesClose(settled, expectedSettled)).toBe(true);

    // Later sweeps with nothing changed rewrite nothing at all.
    renderer.update(camera, "full");
    expect(matricesClose(slotMatrix(scene), settled)).toBe(true);
  });

  it("keeps culled citizens parked while animated ones walk", () => {
    const scene = new THREE.Scene();
    const near = citizenAt("near", { x: 0, y: 0, z: -10 });
    const far = citizenAt("far", { x: 0, y: 0, z: -200 });
    const renderer = new CitizenCrowdRenderer(scene, [near, far]);
    const camera = makeCamera();

    near.position = { x: 0.6, y: 0, z: -10 };
    far.position = { x: 0.6, y: 0, z: -200 };
    renderer.update(camera, "full");

    const instanced = scene.children.find(
      (child) => child instanceof THREE.InstancedMesh
    ) as THREE.InstancedMesh;
    const farMatrix = new THREE.Matrix4();
    instanced.getMatrixAt(1, farMatrix);
    // Parking still wins over the gait: the far citizen stays hidden.
    expect(isParkedHidden(farMatrix)).toBe(true);
    const nearMatrix = new THREE.Matrix4();
    instanced.getMatrixAt(0, nearMatrix);
    expect(isParkedHidden(nearMatrix)).toBe(false);
  });

  it("holds citizens upright when poses are switched off", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("calm", { x: 0, y: 0, z: -10 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();

    citizen.position = { x: 0.6, y: 0, z: -10 };
    renderer.update(camera, "full", { animatePoses: false });

    const expected = new THREE.Matrix4().compose(
      new THREE.Vector3(0.6, 0.8, -10),
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, Math.PI / 2, 0, "XYZ")
      ),
      new THREE.Vector3(1, 1, 1)
    );
    expect(matricesClose(slotMatrix(scene), expected)).toBe(true);
  });
});
