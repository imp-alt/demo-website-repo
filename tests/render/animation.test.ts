import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  advanceCitizenPose,
  createCitizenPoseState,
  advanceCitizenIdle,
  createCitizenIdleState,
  BOB_AMPLITUDE,
  FORWARD_LEAN,
  LEG_SWING_AMPLITUDE,
  ARM_SWING_AMPLITUDE,
  WEIGHT_SHIFT_AMPLITUDE,
  HEAD_TURN_AMPLITUDE,
  STRIDE_CYCLE_WORLD_UNITS,
  STRIDE_PHASE_PER_UNIT,
  HEADING_MOVEMENT_EPSILON,
  headingYaw,
} from "../../src/render/animation/index.js";
import { citizenRandomSeed } from "../../src/render/citizen-appearance.js";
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

  it("swings the legs ±25° and counter-swings the arms ±20° with the stride", () => {
    const state = createCitizenPoseState();
    const quarter = STRIDE_CYCLE_WORLD_UNITS / 4;

    // Quarter stride: sin(phase) = 1 — peak forward leg swing, arms oppose.
    const forward = advanceCitizenPose(state, quarter, 0);
    expect(forward.legSwing).toBeCloseTo(LEG_SWING_AMPLITUDE);
    expect(forward.armSwing).toBeCloseTo(-ARM_SWING_AMPLITUDE);

    // Three-quarter stride: sin(phase) = -1 — the swing mirrors.
    const back = advanceCitizenPose(state, quarter * 2, 0);
    expect(back.legSwing).toBeCloseTo(-LEG_SWING_AMPLITUDE);
    expect(back.armSwing).toBeCloseTo(ARM_SWING_AMPLITUDE);
  });

  it("settles to the neutral upright pose when the citizen stands still", () => {
    const state = createCitizenPoseState();
    advanceCitizenPose(state, 0.3, -0.4);

    const settled = advanceCitizenPose(state, 0, 0);
    expect(settled.moving).toBe(false);
    expect(settled.lean).toBe(0);
    expect(settled.bobY).toBe(0);
    expect(settled.legSwing).toBe(0);
    expect(settled.armSwing).toBe(0);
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

  it("suppresses lean, bob, and swings under reduced motion but keeps facing travel", () => {
    const state = createCitizenPoseState();
    const pose = advanceCitizenPose(state, 0.6, 0, false);

    expect(pose.moving).toBe(true);
    expect(pose.lean).toBe(0);
    expect(pose.bobY).toBe(0);
    expect(pose.legSwing).toBe(0);
    expect(pose.armSwing).toBe(0);
    expect(pose.yaw).toBeCloseTo(Math.PI / 2);
    // The cyclic phase never advances, so re-enabling motion resumes where
    // the citizen left off rather than jumping mid-stride.
    expect(state.phase).toBe(0);
  });
});

describe("citizen idle choreography", () => {
  it("keeps weight shift inside ±3° and look-around inside ±15°", () => {
    const state = createCitizenIdleState(citizenRandomSeed("idle", 5));
    for (let t = 0; t <= 60; t += 0.25) {
      const pose = advanceCitizenIdle(state, citizenRandomSeed("idle", 5), t, {
        moving: false,
        animatePoses: true,
      });
      expect(Math.abs(pose.torsoRoll)).toBeLessThanOrEqual(
        WEIGHT_SHIFT_AMPLITUDE + 1e-9
      );
      expect(Math.abs(pose.headYaw)).toBeLessThanOrEqual(
        HEAD_TURN_AMPLITUDE + 1e-9
      );
    }
  });

  it("freezes completely while simulated time does not advance", () => {
    const seed = citizenRandomSeed("paused", 9);
    const state = createCitizenIdleState(seed);
    const at = (t: number) =>
      advanceCitizenIdle(state, seed, t, {
        moving: false,
        animatePoses: true,
      });
    const first = at(12.5);
    for (let i = 0; i < 4; i++) {
      expect(at(12.5)).toEqual(first);
    }
    // Time genuinely moving changes the pose again.
    let moved = false;
    for (let t = 12.75; t <= 14; t += 0.25) {
      if (
        at(t).torsoRoll !== first.torsoRoll ||
        at(t).headYaw !== first.headYaw
      ) {
        moved = true;
        break;
      }
    }
    expect(moved).toBe(true);
  });

  it("goes neutral while the citizen moves or poses are switched off", () => {
    const seed = citizenRandomSeed("busy", 3);
    const state = createCitizenIdleState(seed);
    expect(
      advanceCitizenIdle(state, seed, 20, { moving: true, animatePoses: true })
    ).toEqual({ torsoRoll: 0, headYaw: 0 });
    expect(
      advanceCitizenIdle(state, seed, 20, {
        moving: false,
        animatePoses: false,
      })
    ).toEqual({ torsoRoll: 0, headYaw: 0 });
  });

  it("is deterministic per citizen seed", () => {
    const sample = (seed: number) => {
      const state = createCitizenIdleState(seed);
      return [1, 2.5, 7, 13.25].map((t) =>
        advanceCitizenIdle(state, seed, t, {
          moving: false,
          animatePoses: true,
        })
      );
    };
    expect(sample(42)).toEqual(sample(42));
    expect(sample(42)).not.toEqual(sample(43));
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
  /** Reads one part's matrix at a dense slot out of the renderer. */
  function partMatrix(
    renderer: CitizenCrowdRenderer,
    part: Parameters<CitizenCrowdRenderer["partMesh"]>[0],
    slot: number
  ): THREE.Matrix4 {
    const mesh = renderer.partMesh(part)!;
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(slot, matrix);
    return matrix;
  }

  it("walks with alternating limb swings and a distance-driven bob", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("walker", { x: 0, y: 0, z: -10 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();
    renderer.update(camera, "full");

    // One simulated step east of a quarter stride length: sin(phase)=1, so
    // the bob is at its peak and the legs are maximally split.
    const quarter = STRIDE_CYCLE_WORLD_UNITS / 4;
    citizen.position = { x: quarter, y: 0, z: -10 };
    renderer.update(camera, "full");

    // The bob rides on walked distance: the feet-plane lift equals the
    // documented peak here.
    expect(renderer.getGroundContactY("walker")).toBeCloseTo(BOB_AMPLITUDE, 5);

    // Legs alternate: at peak swing the two leg instances carry mirrored
    // orientations about the hip, never the same one.
    const leftPeak = new THREE.Quaternion();
    const rightPeak = new THREE.Quaternion();
    partMatrix(renderer, "legLeft", 0).decompose(
      new THREE.Vector3(),
      leftPeak,
      new THREE.Vector3()
    );
    partMatrix(renderer, "legRight", 0).decompose(
      new THREE.Vector3(),
      rightPeak,
      new THREE.Vector3()
    );
    expect(leftPeak.equals(rightPeak)).toBe(false);

    // Another quarter stride puts the phase near π: the swing passes through
    // zero and the bob returns toward the surface.
    citizen.position = { x: quarter * 2, y: 0, z: -10 };
    renderer.update(camera, "full");
    expect(renderer.getGroundContactY("walker")).toBeCloseTo(0, 5);
  });

  it("emits one neutral settle write after motion stops, then goes quiet", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("stopper", { x: 0, y: 0, z: -10 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();
    renderer.update(camera, "full");

    citizen.position = { x: 0.5, y: 0, z: -10 };
    renderer.update(camera, "full");
    // Mid-walk the body is lifted off the surface by the bob.
    expect(renderer.getGroundContactY("stopper")).toBeGreaterThan(0);

    // Motion stops: the next sweep settles onto upright ground contact.
    renderer.update(camera, "full");
    expect(renderer.getGroundContactY("stopper")).toBeCloseTo(0, 5);
    const settledTorso = partMatrix(renderer, "torso", 0);
    const settledHead = partMatrix(renderer, "head", 0);

    // Later sweeps with nothing changed rewrite nothing at all: every part
    // matrix stays byte-identical.
    renderer.update(camera, "full");
    for (const [part, before] of [
      ["torso", settledTorso],
      ["head", settledHead],
    ] as const) {
      const after = partMatrix(renderer, part, 0);
      expect(
        after.elements.every((v, i) => v === before.elements[i]),
        `${part} untouched while idle without a time driver`
      ).toBe(true);
    }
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

    // Parking still wins over the gait: the far citizen stays hidden in
    // every part batch while the near one walks.
    for (const part of ["legLeft", "torso", "head"] as const) {
      expect(isParkedHidden(partMatrix(renderer, part, 1)), part).toBe(true);
      expect(isParkedHidden(partMatrix(renderer, part, 0)), part).toBe(false);
    }
  });

  it("holds citizens upright and swing-free when poses are switched off", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("calm", { x: 0, y: 0, z: -10 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();

    citizen.position = { x: 0.6, y: 0, z: -10 };
    renderer.update(camera, "full", { animatePoses: false });

    // No bob, no swing: feet stay on the ground and the leg instances are
    // symmetric (zero swing on both sides).
    expect(renderer.getGroundContactY("calm")).toBeCloseTo(0, 5);
    const left = new THREE.Quaternion();
    const right = new THREE.Quaternion();
    partMatrix(renderer, "legLeft", 0).decompose(
      new THREE.Vector3(),
      left,
      new THREE.Vector3()
    );
    partMatrix(renderer, "legRight", 0).decompose(
      new THREE.Vector3(),
      right,
      new THREE.Vector3()
    );
    expect(left.equals(right)).toBe(true);
  });

  it("drives idle choreography from simulated time only", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("loiterer", { x: 0, y: 0, z: -10 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();

    renderer.update(camera, "full", { simTime: 0 });
    const atZero = partMatrix(renderer, "torso", 0);

    // Repeated identical simulated time: the sweep stays byte-quiet.
    renderer.update(camera, "full", { simTime: 0 });
    expect(
      partMatrix(renderer, "torso", 0).elements.every(
        (v, i) => v === atZero.elements[i]
      )
    ).toBe(true);

    // Advancing simulated time re-poses the standing body (weight shift).
    let reposed = false;
    for (const t of [1.5, 3, 4.5]) {
      renderer.update(camera, "full", { simTime: t });
      const now = partMatrix(renderer, "torso", 0);
      if (!now.elements.every((v, i) => v === atZero.elements[i])) {
        reposed = true;
        break;
      }
    }
    expect(reposed).toBe(true);
    // Feet never leave the surface while idling.
    expect(renderer.getGroundContactY("loiterer")).toBeCloseTo(0, 5);
  });
});
