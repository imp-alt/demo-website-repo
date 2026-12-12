import { beforeEach, describe, expect, it } from "vitest";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import {
  createScaleCityWorld,
  PopulationSim,
} from "../../src/sim/population.js";
import type { Citizen } from "../../src/core/types/index.js";
import type { GeneratedSettlement } from "../../src/world/settlements/types.js";

const SEED = 424242;
const POPULATION = 300;

beforeEach(() => {
  // The path cache is process-global; routes must never leak between worlds.
  clearPathCache();
});

/** Maps building ids to the settlement whose districts contain them. */
function settlementIndex(
  city: ReturnType<typeof createScaleCityWorld>["city"]
): {
  cityId: string;
  settlementOfBuilding: Map<string, string>;
} {
  const settlements = city.settlements ?? [];
  const settlementOfBuilding = new Map<string, string>();
  for (const settlement of settlements) {
    for (const placement of city.buildings) {
      if (settlement.districtIds.includes(placement.districtId)) {
        settlementOfBuilding.set(placement.id, settlement.id);
      }
    }
  }
  const capital = settlements.find((s) => s.type === "city");
  if (capital === undefined) throw new Error("world has no city settlement");
  return { cityId: capital.id, settlementOfBuilding };
}

describe("cross-settlement commuting", () => {
  it("homes city workers across settlements at spawn", () => {
    const world = createScaleCityWorld({ seed: SEED, population: POPULATION });
    const { cityId, settlementOfBuilding } = settlementIndex(world.city);

    const cityResidents = world.citizens.filter(
      (citizen) => settlementOfBuilding.get(citizen.homeBuildingId!) === cityId
    );
    expect(cityResidents.length).toBeGreaterThan(0);

    const commuters = cityResidents.filter(
      (citizen) =>
        citizen.workBuildingId !== null &&
        settlementOfBuilding.get(citizen.workBuildingId) !== cityId
    );
    // A seeded fraction of city citizens must hold jobs outside the capital;
    // the rest work locally. Both groups exist and are measurable.
    const fraction = commuters.length / cityResidents.length;
    expect(fraction).toBeGreaterThanOrEqual(0.1);
    expect(fraction).toBeLessThan(0.9);

    // Outlying settlements actually hold workplaces to attract the commuters.
    const worksElsewhere = new Set(
      commuters.map((c) => settlementOfBuilding.get(c.workBuildingId!))
    );
    expect(worksElsewhere.size).toBeGreaterThanOrEqual(1);
  });

  it("commutes city citizens along the road network until trips complete", () => {
    const world = createScaleCityWorld({ seed: SEED, population: POPULATION });
    const { cityId, settlementOfBuilding } = settlementIndex(world.city);

    const commuters: Citizen[] = world.citizens.filter(
      (citizen) =>
        settlementOfBuilding.get(citizen.homeBuildingId!) === cityId &&
        citizen.workBuildingId !== null &&
        settlementOfBuilding.get(citizen.workBuildingId) !== cityId
    );
    expect(commuters.length).toBeGreaterThan(0);

    // Brisk walkers over several simulated days: cross-region routes span a
    // few hundred world units, so every commuter gets repeated chances to
    // commit a work journey and finish walking it.
    const sim = new PopulationSim(world, { walkSpeed: 10, journalLimit: 500 });
    const DT = 0.5;
    const TICKS = 3000;
    for (let tick = 0; tick < TICKS; tick++) sim.step(DT, tick);

    // A journey needs runway left in the run to be observable as completed;
    // a few hundred world units at walking speed take well under 150 s.
    const RUNWAY_TICKS = 300;
    let committed = 0;
    let completed = 0;
    for (const commuter of commuters) {
      const journeys = sim.journeysOf(commuter.id);
      const workTrips = journeys.filter(
        (journey) =>
          journey.kind === "work" &&
          journey.destinationBuildingId === commuter.workBuildingId
      );
      for (const trip of workTrips) {
        committed++;
        if (trip.tick > TICKS - RUNWAY_TICKS) continue;
        const arrived = sim
          .arrivalsOf(commuter.id)
          .some(
            (arrival) =>
              arrival.buildingId === commuter.workBuildingId &&
              arrival.tick >= trip.tick
          );
        // Every cross-settlement work journey with runway left ends in an
        // observed arrival at the outlying workplace — none strands a commuter.
        expect(arrived).toBe(true);
        if (arrived) completed++;
      }
    }
    // Trips occur AND complete: commuters left the capital for outlying jobs
    // and were observed arriving there.
    expect(committed).toBeGreaterThan(0);
    expect(completed).toBeGreaterThan(0);
  }, 120_000);
});
