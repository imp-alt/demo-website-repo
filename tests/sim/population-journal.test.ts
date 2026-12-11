import { describe, expect, it } from "vitest";
import {
  createScaleCityWorld,
  PopulationSim,
} from "../../src/sim/population.js";

// Same tick cadence the live world runs at: ten steps per simulated second.
const DT = 0.1;

function stepAll(sim: PopulationSim, ticks: number): void {
  for (let tick = 1; tick <= ticks; tick += 1) {
    sim.step(DT, tick);
  }
}

describe("population observability journals", () => {
  it("records committed journeys toward real buildings once citizens walk", () => {
    const world = createScaleCityWorld({ seed: 7, population: 4 });
    const sim = new PopulationSim(world);
    stepAll(sim, 1500);

    const buildingIds = new Set(world.buildings.map((b) => b.id));
    let total = 0;
    for (const citizen of world.citizens) {
      const journeys = sim.journeysOf(citizen.id);
      total += journeys.length;
      let previousTime = -1;
      for (const journey of journeys) {
        expect(["home", "work", "errand"]).toContain(journey.kind);
        expect(buildingIds.has(journey.destinationBuildingId)).toBe(true);
        expect(journey.tick).toBeGreaterThanOrEqual(1);
        expect(journey.time).toBeGreaterThanOrEqual(previousTime);
        previousTime = journey.time;
      }
    }
    // A quarter-minute of simulation gives every staggered decider plenty
    // of chances; an empty journal city would mean the seam records nothing.
    expect(total).toBeGreaterThan(0);
  });

  it("keeps journals bounded and intents consistent with live state", () => {
    const world = createScaleCityWorld({ seed: 7, population: 3 });
    const sim = new PopulationSim(world, { journalLimit: 2 });
    stepAll(sim, 12000);

    const buildingIds = new Set(world.buildings.map((b) => b.id));
    let longest = 0;
    let arrivalsSeen = 0;
    for (const citizen of world.citizens) {
      const journeys = sim.journeysOf(citizen.id);
      const arrivals = sim.arrivalsOf(citizen.id);
      longest = Math.max(longest, journeys.length);
      arrivalsSeen += arrivals.length;
      expect(journeys.length).toBeLessThanOrEqual(2);
      expect(arrivals.length).toBeLessThanOrEqual(2);
      for (const arrival of arrivals) {
        expect(buildingIds.has(arrival.buildingId)).toBe(true);
      }

      const intent = sim.intentOf(citizen.id);
      expect(intent).not.toBeNull();
      if (intent !== null) {
        if (intent.state === "walking") {
          expect(intent.kind).not.toBeNull();
          expect(intent.destinationBuildingId).not.toBeNull();
          expect(buildingIds.has(intent.destinationBuildingId ?? "")).toBe(
            true
          );
        } else {
          expect(intent.kind).toBeNull();
          expect(intent.destinationBuildingId).toBeNull();
        }
      }
    }
    // The bound must actually bite: long enough running that at least one
    // journal reached its cap rather than never overflowing.
    expect(longest).toBe(2);
    expect(arrivalsSeen).toBeGreaterThan(0);
  });

  it("answers unknown ids with empties, never invented entries", () => {
    const world = createScaleCityWorld({ seed: 7, population: 2 });
    const sim = new PopulationSim(world);
    expect(sim.journeysOf("nobody")).toEqual([]);
    expect(sim.arrivalsOf("nobody")).toEqual([]);
    expect(sim.intentOf("nobody")).toBeNull();
  });

  it("yields identical journals across two identical runs", () => {
    function run(): string[] {
      const world = createScaleCityWorld({ seed: 11, population: 5 });
      const sim = new PopulationSim(world);
      stepAll(sim, 2000);
      return world.citizens.flatMap((citizen) => [
        ...sim
          .journeysOf(citizen.id)
          .map((j) => `${j.tick}:${j.kind}:${j.destinationBuildingId}`),
        ...sim.arrivalsOf(citizen.id).map((a) => `A${a.tick}:${a.buildingId}`),
      ]);
    }
    const first = run();
    expect(first).toEqual(run());
    expect(first.length).toBeGreaterThan(0);
  });
});
