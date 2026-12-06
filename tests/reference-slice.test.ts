import { describe, it, expect } from "vitest";
import { createWorld } from "../src/sim/world.js";
import { advanceCitizen, updateCitizenMovement } from "../src/sim/movement.js";
import {
  findPath,
  findNearestNode,
  clearPathCache,
} from "../src/nav/pathfinding.js";
import { WALK_SPEED } from "../src/sim/movement-types.js";
import { FixedTickClock } from "../src/sim/clock/index.js";
import { makeTickRate } from "../src/sim/clock/index.js";

describe("Reference slice: citizen walks between buildings", () => {
  it("citizen reaches building B after enough ticks", () => {
    clearPathCache();
    const world = createWorld();

    const tickRate = makeTickRate(10);
    const clock = new FixedTickClock(tickRate);

    clock.onTick(() => {
      const dt = 1 / tickRate;
      advanceCitizen(world.citizen, world.navGraph, dt);
    });

    clock.resume();

    // At 1.5 units/sec, 20 units takes ~13.3 seconds. Advance 20 seconds.
    const ticksToAdvance = 200;
    const tickDuration = 1 / tickRate;
    const totalElapsed = tickDuration * ticksToAdvance;
    clock.update(totalElapsed);

    const buildingB = world.buildings[1];
    const citizenPos = world.citizen.position;

    expect(citizenPos.z).toBeCloseTo(buildingB.entryPoint.z, 1);
    expect(citizenPos.x).toBeCloseTo(buildingB.entryPoint.x, 1);
    expect(citizenPos.y).toBeCloseTo(buildingB.entryPoint.y, 1);
  });

  it("citizen does not teleport but moves incrementally", () => {
    clearPathCache();
    const world = createWorld();
    const startPos = { ...world.citizen.position };

    const tickRate = makeTickRate(10);
    const clock = new FixedTickClock(tickRate);
    clock.onTick(() => {
      const dt = 1 / tickRate;
      advanceCitizen(world.citizen, world.navGraph, dt);
    });
    clock.resume();

    clock.update(0.1);

    const endPos = world.citizen.position;
    const dist = Math.sqrt(
      (endPos.x - startPos.x) ** 2 +
        (endPos.y - startPos.y) ** 2 +
        (endPos.z - startPos.z) ** 2
    );

    expect(dist).toBeGreaterThan(0);
    expect(dist).toBeLessThan(1);
  });
});

describe("Pathfinding cache", () => {
  it("same route is not recomputed on repeated calls", () => {
    clearPathCache();
    const world = createWorld();

    const path1 = findPath(world.navGraph, "road-a", "road-b");
    const path2 = findPath(world.navGraph, "road-a", "road-b");

    expect(path1).not.toBeNull();
    expect(path2).toBe(path1); // Same reference — cached result returned.
  });

  it("clearPathCache forces recomputation", () => {
    const world = createWorld();

    const path1 = findPath(world.navGraph, "road-a", "road-b");
    clearPathCache();
    const path2 = findPath(world.navGraph, "road-a", "road-b");

    expect(path1).toEqual(path2);
    expect(path1).not.toBe(path2); // Different reference after cache clear.
  });
});

describe("No-path case", () => {
  it("citizen stays put when no path exists", () => {
    clearPathCache();
    const world = createWorld();

    // Create a graph with a disconnected node.
    const disconnectedGraph = {
      nodes: [
        { id: "a", position: { x: 0, y: 0, z: 0 }, kind: "road" as const },
        { id: "b", position: { x: 10, y: 0, z: 0 }, kind: "road" as const },
        {
          id: "isolated",
          position: { x: 100, y: 0, z: 100 },
          kind: "road" as const,
        },
      ],
      edges: [{ id: "e1", from: "a", to: "b", kind: "road" as const }],
    };

    const startPos = { ...world.citizen.position };

    // Try to path to the isolated node — no path exists.
    updateCitizenMovement(world.citizen, disconnectedGraph, 0.1, "isolated");

    // Citizen should not have moved.
    expect(world.citizen.position.x).toBe(startPos.x);
    expect(world.citizen.position.y).toBe(startPos.y);
    expect(world.citizen.position.z).toBe(startPos.z);
  });
});

describe("Tunable walk speed", () => {
  it("citizen moves faster with higher walk speed", () => {
    clearPathCache();
    const world1 = createWorld();
    const world2 = createWorld();

    const targetNodeId = findNearestNode(world1.navGraph, {
      x: 0,
      y: 0,
      z: 25,
    })!;

    // Move at default speed for 1 second.
    updateCitizenMovement(
      world1.citizen,
      world1.navGraph,
      1.0,
      targetNodeId,
      WALK_SPEED
    );

    // Move at double speed for 1 second.
    updateCitizenMovement(
      world2.citizen,
      world2.navGraph,
      1.0,
      targetNodeId,
      WALK_SPEED * 2
    );

    const dist1 = Math.sqrt(
      (world1.citizen.position.x - world1.citizen.position.x) ** 2 +
        (world1.citizen.position.z - 5) ** 2
    );
    const dist2 = Math.sqrt(
      (world2.citizen.position.x - world2.citizen.position.x) ** 2 +
        (world2.citizen.position.z - 5) ** 2
    );

    // Both should have moved, and the faster one should be further.
    expect(dist2).toBeGreaterThan(dist1);
  });

  it("default walk speed is 1.5 units/sec", () => {
    expect(WALK_SPEED).toBe(1.5);
  });
});
