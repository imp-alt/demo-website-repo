import { describe, it, expect } from "vitest";
import { createWorld } from "../src/sim/world.js";
import { advanceCitizen } from "../src/sim/movement.js";
import { FixedTickClock } from "../src/sim/clock/index.js";
import { makeTickRate } from "../src/sim/clock/index.js";

describe("Reference slice: citizen walks between buildings", () => {
  it("citizen reaches building B after enough ticks", () => {
    // Create the world with one citizen and two buildings.
    const world = createWorld();

    // Create a clock at 10 ticks per second.
    const tickRate = makeTickRate(10);
    const clock = new FixedTickClock(tickRate);

    // Subscribe to tick events to advance the citizen.
    clock.onTick(() => {
      const dt = 1 / tickRate;
      advanceCitizen(world.citizen, world.navGraph, dt);
    });

    // Start the clock.
    clock.resume();

    // Advance 200 ticks (20 seconds at 10 ticks/sec).
    // The citizen needs to travel 20 units (from z=5 to z=25) at 1 unit/sec,
    // so it takes 20 seconds. We advance 21 seconds to ensure arrival.
    const ticksToAdvance = 210;
    const tickDuration = 1 / tickRate;
    const totalElapsed = tickDuration * ticksToAdvance;
    clock.update(totalElapsed);

    // Assert the citizen has reached building B's entry point.
    const buildingB = world.buildings[1];
    const citizenPos = world.citizen.position;

    expect(citizenPos.z).toBeCloseTo(buildingB.entryPoint.z, 1);
    expect(citizenPos.x).toBeCloseTo(buildingB.entryPoint.x, 1);
    expect(citizenPos.y).toBeCloseTo(buildingB.entryPoint.y, 1);
  });

  it("citizen does not teleport but moves incrementally", () => {
    const world = createWorld();
    const startPos = { ...world.citizen.position };

    // Advance one tick.
    const tickRate = makeTickRate(10);
    const clock = new FixedTickClock(tickRate);
    clock.onTick(() => {
      const dt = 1 / tickRate;
      advanceCitizen(world.citizen, world.navGraph, dt);
    });
    clock.resume();

    // Advance one tick (0.1 seconds).
    clock.update(0.1);

    // The citizen should have moved a small distance, not teleported.
    const endPos = world.citizen.position;
    const distance = Math.sqrt(
      (endPos.x - startPos.x) ** 2 +
        (endPos.y - startPos.y) ** 2 +
        (endPos.z - startPos.z) ** 2
    );

    // At 1 unit/sec for 0.1 sec, the citizen should move 0.1 units.
    expect(distance).toBeGreaterThan(0);
    expect(distance).toBeLessThan(1);
  });
});
