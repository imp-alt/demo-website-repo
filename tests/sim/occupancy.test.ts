import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { createWorld } from "../../src/sim/world.js";
import { createBuilding } from "../../src/sim/buildings.js";
import { OccupancyTracker } from "../../src/sim/occupancy.js";
import { enterBuildingActivity } from "../../src/sim/activities/enter-building.js";
import { syncOccupancyMeshes } from "../../src/render/occupancy.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import type { NavGraph } from "../../src/nav/types.js";

const DT = 0.1;

/**
 * Drives an activity until it leaves the "approaching" phase and returns
 * the simulation time of the tick where that happened. Returns maxSeconds
 * if the activity never arrives.
 */
function driveUntilArrival(
  activity: ReturnType<typeof enterBuildingActivity>,
  maxSeconds: number
): number {
  let time = 0;
  while (time < maxSeconds) {
    activity.update(DT, time);
    if (activity.currentPhase !== "approaching") {
      return time;
    }
    time += DT;
  }
  return time;
}

function makeMesh(): THREE.Mesh {
  return new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial()
  );
}

describe("OccupancyTracker", () => {
  it("records entry and exit with times and occupants", () => {
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const citizen = world.citizen;
    const building = world.buildings[0];

    expect(tracker.enterBuilding(citizen, building, 10)).toBe(true);
    expect(tracker.isOccupied(citizen.id)).toBe(true);
    expect(tracker.getOccupants(building)).toEqual([citizen.id]);
    expect(tracker.occupancyCount(building)).toBe(1);

    const record = tracker.getRecord(citizen.id);
    expect(record).not.toBeNull();
    expect(record!.citizenId).toBe(citizen.id);
    expect(record!.buildingId).toBe(building.id);
    expect(record!.entryTime).toBe(10);
    expect(record!.exitTime).toBeNull();

    expect(tracker.exitBuilding(citizen, building, 25)).toBe(true);
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    expect(tracker.getOccupants(building)).toEqual([]);
    expect(tracker.occupancyCount(building)).toBe(0);
    expect(record!.exitTime).toBe(25);

    expect(tracker.getHistory()).toHaveLength(1);
    expect(tracker.getHistory()[0]).toBe(record);
  });

  it("ignores a duplicate entry while the citizen is inside", () => {
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const citizen = world.citizen;
    const building = world.buildings[0];

    expect(tracker.enterBuilding(citizen, building, 1)).toBe(true);
    expect(tracker.enterBuilding(citizen, building, 2)).toBe(false);
    expect(tracker.enterBuilding(citizen, world.buildings[1], 3)).toBe(false);
    expect(tracker.getHistory()).toHaveLength(1);
    expect(tracker.getRecord(citizen.id)!.entryTime).toBe(1);
  });

  it("treats exit without entry, and exit from the wrong building, as no-ops", () => {
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const citizen = world.citizen;
    const buildingA = world.buildings[0];
    const buildingB = world.buildings[1];

    expect(tracker.exitBuilding(citizen, buildingA, 5)).toBe(false);
    expect(tracker.getHistory()).toHaveLength(0);

    tracker.enterBuilding(citizen, buildingA, 1);
    expect(tracker.exitBuilding(citizen, buildingB, 2)).toBe(false);
    expect(tracker.isOccupied(citizen.id)).toBe(true);
    expect(tracker.getRecord(citizen.id)!.exitTime).toBeNull();
  });
});

describe("Enter-building activity (headless)", () => {
  it("citizen walks to the entry point and is occupied on arrival", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const building = world.buildings[1]; // Building B, 20 units away.
    const activity = enterBuildingActivity(world.citizen, building, {
      navGraph: world.navGraph,
      tracker,
    });

    const time = driveUntilArrival(activity, 30);

    expect(activity.currentPhase).toBe("inside");
    expect(time).toBeGreaterThan(0);
    expect(tracker.isOccupied(world.citizen.id)).toBe(true);
    expect(tracker.getOccupants(building)).toEqual([world.citizen.id]);
    expect(tracker.occupancyCount(building)).toBe(1);

    const record = tracker.getRecord(world.citizen.id);
    expect(record!.buildingId).toBe(building.id);
    expect(record!.entryTime).toBeCloseTo(time, 5);
    expect(record!.exitTime).toBeNull();

    // The citizen stands at the entry point, not somewhere on the way.
    const entry = building.entryPoint;
    const pos = world.citizen.position;
    expect(pos.x).toBeCloseTo(entry.x, 5);
    expect(pos.y).toBeCloseTo(entry.y, 5);
    expect(pos.z).toBeCloseTo(entry.z, 5);
  });

  it("hides the mesh while inside and shows it again at the exit point", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const building = world.buildings[1];
    const activity = enterBuildingActivity(world.citizen, building, {
      navGraph: world.navGraph,
      tracker,
    });
    const mesh = makeMesh();
    const pairs = [{ citizen: world.citizen, mesh }];

    // Outside: mesh visible and positioned with the citizen.
    syncOccupancyMeshes(pairs, tracker);
    expect(mesh.visible).toBe(true);
    expect(mesh.position.z).toBeCloseTo(world.citizen.position.z, 5);

    let time = driveUntilArrival(activity, 30);
    expect(activity.currentPhase).toBe("inside");

    // Inside: mesh hidden; the citizen stops moving.
    syncOccupancyMeshes(pairs, tracker);
    expect(mesh.visible).toBe(false);
    const insidePos = { ...world.citizen.position };
    for (let i = 0; i < 20; i++) {
      time += DT;
      activity.update(DT, time);
    }
    expect(world.citizen.position).toEqual(insidePos);
    syncOccupancyMeshes(pairs, tracker);
    expect(mesh.visible).toBe(false);

    // Finish: citizen emerges at the exit point, occupancy cleared.
    activity.finish(time);
    expect(activity.currentPhase).toBe("exited");
    expect(tracker.isOccupied(world.citizen.id)).toBe(false);
    expect(tracker.getOccupants(building)).toEqual([]);
    expect(tracker.occupancyCount(building)).toBe(0);
    // getRecord only exposes open records; the closed record lives in history.
    const closed = tracker.getHistory()[0];
    expect(closed.exitTime).toBeCloseTo(time, 5);

    const exit = building.exitPoint;
    expect(world.citizen.position.x).toBeCloseTo(exit.x, 5);
    expect(world.citizen.position.y).toBeCloseTo(exit.y, 5);
    expect(world.citizen.position.z).toBeCloseTo(exit.z, 5);

    // Outside again: mesh shown and already at the citizen's position.
    syncOccupancyMeshes(pairs, tracker);
    expect(mesh.visible).toBe(true);
    expect(mesh.position.z).toBeCloseTo(world.citizen.position.z, 5);
    expect(mesh.position.y).toBeCloseTo(world.citizen.position.y + 0.8, 5);

    // A second finish is a no-op.
    activity.finish(time + 1);
    expect(tracker.getHistory()).toHaveLength(1);
    expect(closed.exitTime).toBeCloseTo(time, 5);
  });

  it("never marks a citizen occupied when there is no route", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();

    // A graph whose two road nodes are disconnected: no path exists from
    // the citizen's node to the building's nearest node.
    const graph: NavGraph = {
      nodes: [
        { id: "start", position: { x: 0, y: 0, z: 0 }, kind: "road" },
        { id: "isolated", position: { x: 100, y: 0, z: 0 }, kind: "road" },
      ],
      edges: [],
    };
    const lonely = createBuilding("lonely", "residential", {
      x: 100,
      y: 0,
      z: 0,
    });
    const citizen = world.citizen;
    const startPos = { ...citizen.position };

    const activity = enterBuildingActivity(citizen, lonely, {
      navGraph: graph,
      tracker,
    });
    const mesh = makeMesh();

    let time = 0;
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time);
      time += DT;
    }

    expect(activity.currentPhase).toBe("approaching");
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    expect(tracker.getOccupants(lonely)).toEqual([]);
    expect(tracker.occupancyCount(lonely)).toBe(0);
    expect(tracker.getHistory()).toHaveLength(0);
    expect(citizen.position).toEqual(startPos);

    syncOccupancyMeshes([{ citizen, mesh }], tracker);
    expect(mesh.visible).toBe(true);

    // Finishing without entering records nothing and moves nothing.
    activity.finish(time);
    expect(activity.currentPhase).toBe("approaching");
    expect(tracker.getHistory()).toHaveLength(0);
    expect(citizen.position).toEqual(startPos);
  });
});
