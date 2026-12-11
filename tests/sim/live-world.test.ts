import { beforeEach, describe, expect, it } from "vitest";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import { createLiveWorld, type LiveWorld } from "../../src/sim/live-world.js";

const SEED = 424242;
const POPULATION = 60;
const TICKS = 50;
/** Camera at the origin exercises the distance bands without pinning one. */
const CAMERA = { x: 0, y: 0, z: 0 };

beforeEach(() => {
  // The path cache is process-global; a fresh graph must never inherit
  // routes computed against a previous test's node ids.
  clearPathCache();
});

function makeWorld(): LiveWorld {
  return createLiveWorld({ seed: SEED, population: POPULATION });
}

/** Observable simulation state, for deterministic comparison. */
function stateSnapshot(world: LiveWorld): unknown {
  return {
    citizens: world.populationSim.citizens.map((citizen) => ({
      x: citizen.position.x,
      y: citizen.position.y,
      z: citizen.position.z,
    })),
    vehicles: world.vehicleSystem.listVehicleIds().map((id) => {
      const snapshot = world.vehicleSystem.vehicleOf(id);
      return snapshot ? { ...snapshot.position } : null;
    }),
  };
}

describe("live world assembly", () => {
  it("assembles the seeded population, shuttles, and any bus route", () => {
    const world = makeWorld();
    expect(world.scaleWorld.citizens.length).toBe(POPULATION);
    // The documented time model: every tick advances half a simulated second
    // (see LIVE_TICK_SECONDS in src/sim/live-world.ts).
    expect(world.tickSeconds).toBeCloseTo(0.5);

    const vehicleIds = world.vehicleSystem.listVehicleIds();
    expect(vehicleIds).toContain("vehicle-delivery");
    expect(vehicleIds).toContain("vehicle-waste");

    // Buses exist exactly when the generated city placed two transit
    // facilities to host the loop route.
    const transitPlacements = world.scaleWorld.city.buildings.filter(
      (building) => building.type === "transit"
    ).length;
    if (transitPlacements >= 2) {
      expect(world.transitSystem.listBusIds().length).toBeGreaterThan(0);
    } else {
      expect(world.transitSystem.listBusIds()).toEqual([]);
    }
  });

  it("steps citizens and vehicles deterministically across ticks", () => {
    const first = makeWorld();
    const second = makeWorld();
    for (let tick = 0; tick < TICKS; tick++) {
      const hourOfDay = 8 + (tick % 24);
      first.stepTick(tick, hourOfDay, CAMERA);
      second.stepTick(tick, hourOfDay, CAMERA);
    }
    expect(stateSnapshot(first)).toEqual(stateSnapshot(second));

    // The wiring genuinely drives the world: the delivery shuttle left its
    // registered start position while ticking.
    const pristine = makeWorld();
    const start =
      pristine.vehicleSystem.vehicleOf("vehicle-delivery")?.position;
    const moved = first.vehicleSystem.vehicleOf("vehicle-delivery")?.position;
    expect(moved).toBeDefined();
    expect(moved).not.toEqual(start);
  });

  it("accumulates frame time until the next tick resets it", () => {
    const world = makeWorld();
    world.recordFrameTime(0.04);
    expect(world.secondsSinceTick).toBeCloseTo(0.04);
    world.stepTick(0, 12, CAMERA);
    expect(world.secondsSinceTick).toBe(0);
  });
});
