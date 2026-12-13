import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CameraSuite } from "../../src/render/cameras/index.js";
import {
  ORBIT_MAX_DISTANCE,
  ORBIT_POSITION,
  TOPDOWN_HEIGHT,
} from "../../src/render/cameras/camera-suite.js";

const DT = 1 / 60;

/** Advances the suite by whole frames so transitions and chasing run. */
function step(suite: CameraSuite, seconds: number, dt = DT): void {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i++) {
    suite.update(dt);
  }
}

function directionOf(camera: THREE.Camera): THREE.Vector3 {
  return camera.getWorldDirection(new THREE.Vector3());
}

describe("camera suite modes", () => {
  it("starts on the orbit view framing the whole city", () => {
    const suite = new CameraSuite(undefined, 16 / 9);
    expect(suite.getMode()).toBe("orbit");
    expect(suite.camera.position.x).toBeCloseTo(ORBIT_POSITION.x, 6);
    expect(suite.camera.position.y).toBeCloseTo(ORBIT_POSITION.y, 6);
    expect(suite.camera.position.z).toBeCloseTo(ORBIT_POSITION.z, 6);
  });

  // AC2: the zoom-out envelope must never clip the expanded map — the far
  // plane has to reach past the farthest orbit distance plus the map's far
  // corner (half-diagonal of the 1200×1200 extent) with relief margin.
  it("keeps the far plane covering zoom-out plus the far map corner", () => {
    const suite = new CameraSuite(undefined, 16 / 9);
    const halfDiagonal = Math.hypot(600, 600); // 1200×1200 map, centred.
    const reliefMargin = 100; // hills and water sheet above datum.
    expect(suite.camera.far).toBeGreaterThan(
      ORBIT_MAX_DISTANCE + halfDiagonal + reliefMargin
    );
    // And the zoom-out limit really frames the whole map from above:
    // half-map 600 / tan(fov/2 = 30°) ≈ 1040 must fit inside it.
    expect(ORBIT_MAX_DISTANCE).toBeGreaterThan(600 / Math.tan(Math.PI / 6));
  });

  it("switches modes smoothly and converges without teleporting", () => {
    const suite = new CameraSuite(undefined, 16 / 9);
    const start = suite.camera.position.clone();

    suite.setMode("topdown");
    // One small frame moves the camera only a fraction of the way: a
    // mode switch must never snap the viewpoint.
    suite.update(DT);
    const firstStep = suite.camera.position.distanceTo(start);
    const totalGap = start.distanceTo(new THREE.Vector3(0, TOPDOWN_HEIGHT, 0));
    expect(firstStep).toBeGreaterThan(0);
    expect(firstStep).toBeLessThan(totalGap / 2);

    // Mid-transition the camera sits between start and end.
    step(suite, 0.6);
    const mid = suite.camera.position.clone();
    expect(mid.distanceTo(start)).toBeGreaterThan(0);
    expect(
      mid.distanceTo(new THREE.Vector3(0, TOPDOWN_HEIGHT, 0))
    ).toBeGreaterThan(0);

    // Past the transition duration the camera holds the top-down pose.
    step(suite, 0.6);
    expect(suite.camera.position.x).toBeCloseTo(0, 5);
    expect(suite.camera.position.y).toBeCloseTo(TOPDOWN_HEIGHT, 5);
    expect(suite.camera.position.z).toBeCloseTo(0, 5);
    const dir = directionOf(suite.camera);
    expect(dir.y).toBeCloseTo(-1, 3);
  });

  it("poses street level near the ground looking at the focus point", () => {
    const suite = new CameraSuite(undefined, 16 / 9);
    const focus = { x: 10, y: 0, z: -5 };
    suite.setFocus(focus);
    suite.setMode("street");
    step(suite, 1.3);

    expect(suite.camera.position.y).toBeCloseTo(2, 5);
    const dx = suite.camera.position.x - focus.x;
    const dz = suite.camera.position.z - focus.z;
    expect(Math.hypot(dx, dz)).toBeCloseTo(8, 5);

    // The camera looks at the focus: forward points from the pose to it.
    const toFocus = new THREE.Vector3(focus.x, focus.y, focus.z).sub(
      suite.camera.position
    );
    const dot = directionOf(suite.camera).dot(toFocus.normalize());
    expect(dot).toBeGreaterThan(0.99);
  });

  it("leaves the camera resting where it stands in free mode", () => {
    const suite = new CameraSuite(undefined, 16 / 9);
    const before = suite.camera.position.clone();
    suite.setMode("free");
    step(suite, 1.3);
    expect(suite.camera.position.equals(before)).toBe(true);
  });
});

describe("camera suite follow modes", () => {
  it("tracks a citizen that moves between updates", () => {
    const suite = new CameraSuite(undefined, 16 / 9);
    const citizen = { x: 0, y: 0, z: 0 };
    suite.setCitizenPositionProvider(() => ({ ...citizen }));

    suite.followCitizen("c-1");
    expect(suite.getMode()).toBe("citizen-follow");

    // Settle behind the standing citizen at the follow offset.
    step(suite, 4);
    expect(suite.camera.position.x).toBeCloseTo(citizen.x + 7, 1);
    expect(suite.camera.position.y).toBeCloseTo(citizen.y + 5, 1);
    expect(suite.camera.position.z).toBeCloseTo(citizen.z + 7, 1);

    // The citizen walks; the camera follows to the new anchor.
    citizen.x = 20;
    citizen.z = 20;
    step(suite, 4);
    expect(suite.camera.position.x).toBeCloseTo(27, 1);
    expect(suite.camera.position.z).toBeCloseTo(27, 1);

    // Looking at the citizen, not past it.
    const toCitizen = new THREE.Vector3(citizen.x, citizen.y, citizen.z).sub(
      suite.camera.position
    );
    const dot = directionOf(suite.camera).dot(toCitizen.normalize());
    expect(dot).toBeGreaterThan(0.99);
  });

  it("tracks a vehicle through its own position provider", () => {
    const suite = new CameraSuite(undefined, 16 / 9);
    const vehicle = { x: -30, y: 0, z: 12 };
    suite.setVehiclePositionProvider(() => ({ ...vehicle }));

    suite.followVehicle("vehicle-delivery");
    expect(suite.getMode()).toBe("vehicle-follow");
    step(suite, 4);
    expect(suite.camera.position.x).toBeCloseTo(vehicle.x + 7, 1);
    expect(suite.camera.position.z).toBeCloseTo(vehicle.z + 7, 1);

    vehicle.x = -10;
    step(suite, 4);
    expect(suite.camera.position.x).toBeCloseTo(-3, 1);
  });

  it("holds still once the follow target is cleared", () => {
    const suite = new CameraSuite(undefined, 16 / 9);
    const entity = { x: 0, y: 0, z: 0 };
    suite.setCitizenPositionProvider(() => ({ ...entity }));
    suite.followCitizen("c-1");
    step(suite, 4);

    suite.clearFollow();
    const held = suite.camera.position.clone();

    // The entity keeps walking, but an untracked camera does not move.
    entity.x = 50;
    entity.z = -50;
    step(suite, 4);
    expect(suite.camera.position.equals(held)).toBe(true);
  });
});
