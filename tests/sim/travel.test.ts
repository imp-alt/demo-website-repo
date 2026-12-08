import { describe, it, expect, beforeEach } from "vitest";
import type {
  Building,
  Citizen,
  Position,
} from "../../src/core/types/index.js";
import type { NavGraph, NavNode, NavEdge } from "../../src/nav/types.js";
import { buildGraph } from "../../src/nav/builder.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import { OccupancyTracker } from "../../src/sim/occupancy.js";
import {
  travelActivity,
  type TravelActivity,
} from "../../src/sim/activities/travel/index.js";

const DT = 0.1;
const WALK_SPEED = 10;

/** Builds a citizen entity directly, so the test controls every field. */
function makeCitizen(id: string, position: Position): Citizen {
  return {
    id,
    name: "Test Citizen",
    position,
    needs: {
      hunger: 0,
      thirst: 0,
      energy: 0,
      hygiene: 0,
      comfort: 0,
      social: 0,
      leisure: 0,
    },
    money: { amount: 0, currency: "USD" },
    currentActivity: null,
    homeBuildingId: null,
    workBuildingId: null,
  };
}

/** Builds a building whose entry point sits at position.z + 5. */
function makeBuilding(id: string, position: Position, capacity = 0): Building {
  return {
    id,
    type: "commercial",
    position,
    entryPoint: { x: position.x, y: 0, z: position.z + 5 },
    exitPoint: { x: position.x, y: 0, z: position.z - 5 },
    capacity,
    occupants: [],
  };
}

// Buildings: A's entry is at (0,0,3), B's entry at (0,0,6).
const BUILDING_A = makeBuilding("building-a", { x: 0, y: 0, z: -2 });
const BUILDING_B = makeBuilding("building-b", { x: 0, y: 0, z: 1 });
// C's entry is at (50,0,3); its graph node is isolated (unreachable).
const BUILDING_C = makeBuilding("building-c", { x: 50, y: 0, z: -2 });

/**
 * Linear graph: n-start (0,0,0) — n-a (0,0,3) — n-b (0,0,6), plus an
 * isolated n-c (50,0,3) matching building C's entry point.
 */
function makeTravelGraph(): NavGraph {
  const nodes: NavNode[] = [
    { id: "n-start", position: { x: 0, y: 0, z: 0 }, kind: "road" },
    { id: "n-a", position: { x: 0, y: 0, z: 3 }, kind: "building-entry" },
    { id: "n-b", position: { x: 0, y: 0, z: 6 }, kind: "building-entry" },
    { id: "n-c", position: { x: 50, y: 0, z: 3 }, kind: "building-entry" },
  ];
  const edges: NavEdge[] = [
    { id: "e-1", from: "n-start", to: "n-a", kind: "road" },
    { id: "e-2", from: "n-a", to: "n-b", kind: "road" },
  ];
  return buildGraph(nodes, edges);
}

/**
 * Drives the activity until it reaches a terminal phase or the time budget
 * runs out. Returns the simulation time reached.
 */
function driveUntilTerminal(
  activity: TravelActivity,
  maxSeconds: number
): number {
  let time = 0;
  while (time < maxSeconds && !activity.isTerminal) {
    activity.update(DT, time);
    time += DT;
  }
  return time;
}

describe("travel activity", () => {
  beforeEach(() => {
    // The A* path cache is module-level; each test builds fresh graphs.
    clearPathCache();
  });

  it("walks the citizen to the destination and arrives at its entry", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [BUILDING_A, BUILDING_B],
      destinationId: "building-b",
      walkSpeed: WALK_SPEED,
    });

    const endTime = driveUntilTerminal(activity, 30);

    expect(activity.isTerminal).toBe(true);
    expect(activity.currentPhase).toBe("arrived");
    expect(activity.hasArrived).toBe(true);
    expect(activity.arrivalTime).not.toBeNull();
    expect(endTime).toBeLessThan(30);
    expect(citizen.position).toEqual(BUILDING_B.entryPoint);
  });

  it("records no occupancy: the destination activity is excluded", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const tracker = new OccupancyTracker();
    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [BUILDING_A, BUILDING_B],
      destinationId: "building-a",
      tracker,
      walkSpeed: WALK_SPEED,
    });

    driveUntilTerminal(activity, 30);

    expect(activity.currentPhase).toBe("arrived");
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    expect(tracker.getHistory()).toHaveLength(0);
  });

  it("recovers to an alternate when the destination is full", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const tracker = new OccupancyTracker();
    // Fill building A (capacity 1) with a different citizen.
    tracker.enterBuilding(
      makeCitizen("citizen-2", { x: 0, y: 0, z: 0 }),
      { ...BUILDING_A, capacity: 1 },
      0
    );

    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [{ ...BUILDING_A, capacity: 1 }, BUILDING_B],
      destinationId: "building-a",
      tracker,
      walkSpeed: WALK_SPEED,
    });

    driveUntilTerminal(activity, 30);

    expect(activity.currentPhase).toBe("arrived");
    expect(activity.destinationBuilding?.id).toBe("building-b");
    expect(activity.lastRecoveryReason).toBe("full");
    expect(activity.recoveryAttempts).toBe(1);
    expect(citizen.position).toEqual(BUILDING_B.entryPoint);
    // Recovery does not fabricate occupancy records.
    expect(tracker.getHistory()).toHaveLength(1);
  });

  it("recovers to an alternate when the destination is closed", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [BUILDING_A, BUILDING_B],
      destinationId: "building-a",
      isAvailable: (building) => building.id !== "building-a",
      walkSpeed: WALK_SPEED,
    });

    driveUntilTerminal(activity, 30);

    expect(activity.currentPhase).toBe("arrived");
    expect(activity.destinationBuilding?.id).toBe("building-b");
    expect(activity.lastRecoveryReason).toBe("closed");
    expect(citizen.position).toEqual(BUILDING_B.entryPoint);
  });

  it("recovers to an alternate when the destination is unreachable", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [BUILDING_B, BUILDING_C],
      destinationId: "building-c",
      walkSpeed: WALK_SPEED,
    });

    // The constructor already detected the unreachable destination and
    // recovered before the first update.
    expect(activity.lastRecoveryReason).toBe("unreachable");
    expect(activity.destinationBuilding?.id).toBe("building-b");

    driveUntilTerminal(activity, 30);

    expect(activity.currentPhase).toBe("arrived");
    expect(citizen.position).toEqual(BUILDING_B.entryPoint);
  });

  it("fails terminally when every candidate is closed, citizen stays put", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [BUILDING_A, BUILDING_B],
      destinationId: "building-a",
      isAvailable: () => false,
      walkSpeed: WALK_SPEED,
    });

    driveUntilTerminal(activity, 30);

    expect(activity.isTerminal).toBe(true);
    expect(activity.currentPhase).toBe("failed");
    expect(activity.failureReason).toBe("no-alternative-destination");
    expect(citizen.position).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("fails terminally when the only destination is unreachable", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [BUILDING_C],
      destinationId: "building-c",
      walkSpeed: WALK_SPEED,
    });

    expect(activity.isTerminal).toBe(true);
    expect(activity.currentPhase).toBe("failed");
    expect(activity.failureReason).toBe("no-alternative-destination");
    expect(activity.lastRecoveryReason).toBe("unreachable");
    expect(citizen.position).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("stops recovering once the attempt budget is exhausted", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const tracker = new OccupancyTracker();
    tracker.enterBuilding(
      makeCitizen("citizen-2", { x: 0, y: 0, z: 0 }),
      { ...BUILDING_A, capacity: 1 },
      0
    );

    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [{ ...BUILDING_A, capacity: 1 }, BUILDING_B],
      destinationId: "building-a",
      tracker,
      maxRecoveryAttempts: 0,
      walkSpeed: WALK_SPEED,
    });

    driveUntilTerminal(activity, 30);

    expect(activity.isTerminal).toBe(true);
    expect(activity.currentPhase).toBe("failed");
    expect(activity.failureReason).toBe("recovery-attempts-exhausted");
    expect(citizen.position).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("recovers from a route blocked mid-walk and ends terminal, never stuck", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [BUILDING_A, BUILDING_B],
      destinationId: "building-a",
      walkSpeed: WALK_SPEED,
    });

    // Walk one tick so the route is in use, then break the graph under the
    // citizen: node n-a and its edges disappear.
    activity.update(DT, 0);
    graph.nodes = graph.nodes.filter((node) => node.id !== "n-a");
    graph.edges = graph.edges.filter(
      (edge) => edge.from !== "n-a" && edge.to !== "n-a"
    );

    driveUntilTerminal(activity, 30);

    expect(activity.isTerminal).toBe(true);
    expect(activity.currentPhase).toBe("failed");
    expect(activity.lastRecoveryReason).toBe("route-blocked");
    // The citizen never gets permanently stuck walking: the activity is
    // terminal and the citizen stands still.
    const frozen = { ...citizen.position };
    activity.update(DT, 30);
    expect(citizen.position).toEqual(frozen);
  });

  it("fails terminally for an unknown destination id", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [BUILDING_A, BUILDING_B],
      destinationId: "building-unknown",
      walkSpeed: WALK_SPEED,
    });

    expect(activity.isTerminal).toBe(true);
    expect(activity.currentPhase).toBe("failed");
    expect(activity.failureReason).toBe("destination-unresolved");
  });

  it("retargets mid-walk to a new destination and arrives there", () => {
    const graph = makeTravelGraph();
    const citizen = makeCitizen("citizen-1", { x: 0, y: 0, z: 0 });
    const activity = travelActivity(citizen, {
      navGraph: graph,
      buildings: [BUILDING_A, BUILDING_B],
      destinationId: "building-a",
      walkSpeed: WALK_SPEED,
    });

    expect(activity.retarget("building-b")).toBe(true);
    expect(activity.destinationBuilding?.id).toBe("building-b");
    expect(activity.retarget("building-unknown")).toBe(false);

    driveUntilTerminal(activity, 30);

    expect(activity.currentPhase).toBe("arrived");
    expect(citizen.position).toEqual(BUILDING_B.entryPoint);
  });
});
