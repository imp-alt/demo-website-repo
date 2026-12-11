import { describe, expect, it } from "vitest";
import { AdaptiveUpdatePolicy } from "../../src/sim/adaptive/index.js";
import {
  createScaleCityWorld,
  PopulationSim,
} from "../../src/sim/population.js";

// Same tick cadence the live world runs at: ten steps per simulated second.
const DT = 0.1;

/**
 * Reproduces the Citizen Observatory defect: the view drives the world with a
 * static focus point, so residents beyond the mid band sit in the far update
 * band (one step per 4 ticks) forever. If a far resident's update phase never
 * coincides with its decision-cadence phase, its decision opportunities are
 * dropped every time and the resident freezes at spawn — no journey, no
 * movement, empty dossier. The gate must defer updates, never decisions.
 */
describe("gated population decision cadence", () => {
  it("lets every far-banded resident commit journeys under a static focus", () => {
    const world = createScaleCityWorld({ seed: 424242, population: 24 });
    const policy = new AdaptiveUpdatePolicy();
    // Every resident far beyond the mid band, exactly as the observatory's
    // static focus leaves most of the city; distances never refresh.
    const distances = new Map<string, number>(
      world.citizens.map((citizen) => [citizen.id, 400])
    );
    policy.setDistances(distances);
    const sim = new PopulationSim(world, {
      updateGate: (citizenId, tick) => policy.shouldRun(citizenId, tick),
    });

    for (let tick = 1; tick <= 2000; tick += 1) {
      sim.step(DT, tick);
    }

    const silent = world.citizens
      .filter((citizen) => sim.journeysOf(citizen.id).length === 0)
      .map((citizen) => citizen.id);
    expect(silent).toEqual([]);
    // And they genuinely walked: at least one far resident moved off spawn.
    const moved = world.citizens.some(
      (citizen) => sim.intentOf(citizen.id)?.state === "walking"
    );
    expect(moved).toBe(true);
  }, 120_000);
});
