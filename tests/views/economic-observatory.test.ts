import { describe, expect, it } from "vitest";
import { createLiveWorld } from "../../src/sim/live-world.js";
import { ELECTRICITY, WATER } from "../../src/core/types/index.js";
import { readEconomicObservatory } from "../../src/views/economic-observatory/index.js";

// A small seeded live world: enough districts and workplaces to exercise the
// four panels cheaply without a DOM.
const world = createLiveWorld({ seed: 7, population: 8 });

describe("economic observatory read model", () => {
  it("matches employment counts against an independent pass over citizens", () => {
    const snapshot = readEconomicObservatory(world);
    const citizens = world.populationSim.citizens;

    expect(snapshot.population).toBe(citizens.length);
    expect(snapshot.employment.employed).toBe(
      citizens.filter((citizen) => citizen.workBuildingId !== null).length
    );
    expect(snapshot.employment.unemployed).toBe(
      citizens.filter((citizen) => citizen.workBuildingId === null).length
    );
    expect(snapshot.employment.employed + snapshot.employment.unemployed).toBe(
      snapshot.population
    );
    if (snapshot.population > 0) {
      expect(snapshot.employment.employmentRate).toBeCloseTo(
        snapshot.employment.employed / snapshot.population
      );
    }

    // Every district's resident and employed counts agree with a recount
    // keyed by home placement district.
    const districtById = new Map(
      world.scaleWorld.city.buildings.map((placement) => [
        placement.id,
        placement.districtId,
      ])
    );
    for (const row of snapshot.employment.districts) {
      const residents = citizens.filter(
        (citizen) =>
          citizen.homeBuildingId !== null &&
          districtById.get(citizen.homeBuildingId) === row.districtId
      );
      expect(row.residents).toBe(residents.length);
      expect(row.employed).toBe(
        residents.filter((citizen) => citizen.workBuildingId !== null).length
      );
    }

    // Workplace-kind worker counts sum to the total number of employed
    // residents whose workplace has a known placement.
    const kindTotal = snapshot.employment.workplaceKinds.reduce(
      (sum, entry) => sum + entry.workers,
      0
    );
    const placedWorkplaces = citizens.filter((citizen) =>
      world.scaleWorld.city.buildings.some(
        (placement) => placement.id === citizen.workBuildingId
      )
    );
    expect(kindTotal).toBe(placedWorkplaces.length);

    // Top employers mirror the per-building staffing counts, most first.
    const workersByBuilding = new Map<string, number>();
    for (const citizen of citizens) {
      if (citizen.workBuildingId !== null) {
        workersByBuilding.set(
          citizen.workBuildingId,
          (workersByBuilding.get(citizen.workBuildingId) ?? 0) + 1
        );
      }
    }
    let previousWorkers = Number.POSITIVE_INFINITY;
    for (const employer of snapshot.employment.topEmployers) {
      expect(employer.workers).toBe(
        workersByBuilding.get(employer.buildingId) ?? 0
      );
      expect(employer.workers).toBeLessThanOrEqual(previousWorkers);
      previousWorkers = employer.workers;
    }
  });

  it("equals direct waste, cleanliness, and utility system snapshots", () => {
    const snapshot = readEconomicObservatory(world);

    // Per-district waste totals and capacities equal the sum of the wired
    // storage snapshots for that district's placements.
    for (const row of snapshot.resourceCirculation.districts) {
      let expectedStored = 0;
      let expectedCapacity = 0;
      for (const placement of world.scaleWorld.city.buildings) {
        if (placement.districtId !== row.districtId) {
          continue;
        }
        const container = world.wasteStorageSystem.storageOf(placement.id);
        if (container !== null) {
          expectedStored += container.total;
          expectedCapacity += container.capacity;
        }
      }
      expect(row.wasteStored).toBe(expectedStored);
      expect(row.wasteCapacity).toBe(expectedCapacity);
      expect(row.cleanliness).toBe(
        world.cleanlinessSystem.districtOf(row.districtId)?.cleanliness ?? null
      );
    }
    expect(snapshot.resourceCirculation.cityCleanliness).toBe(
      world.cleanlinessSystem.cityCleanliness()
    );

    // Utility rows carry the network's own supply numbers.
    for (const row of snapshot.resourceCirculation.utilities) {
      const supply = world.utilityNetwork.supplyOf(row.utilityId);
      expect(supply).not.toBeNull();
      expect(row.capacity).toBe(supply?.capacity ?? 0);
      expect(row.available).toBe(supply?.available ?? 0);
      expect(row.availability).toBe(supply?.availability ?? 0);
      expect(row.unmetDemand).toBe(supply?.unmetDemand ?? 0);
      expect(row.totalConsumed).toBe(supply?.totalConsumed ?? 0);
    }
    expect(
      snapshot.resourceCirculation.utilities.map((row) => row.utilityId)
    ).toEqual([ELECTRICITY, WATER]);

    // The unmet-build count equals a direct pass over registered buildings.
    const allStates = world.utilityNetwork.allBuildings();
    expect(snapshot.resourceCirculation.suppliedBuildings).toBe(
      allStates.length
    );
    expect(snapshot.resourceCirculation.buildingsWithoutSupply).toBe(
      allStates.filter((state) => !state.operational).length
    );
  });

  it("derives business and supply-chain rows from shared-sim facts only", () => {
    const snapshot = readEconomicObservatory(world);

    // One row per workplace placement in the generated city.
    const workplaceTypes = new Set([
      "office",
      "factory",
      "warehouse",
      "grocery",
      "restaurant",
      "farm",
    ]);
    const expectedWorkplaces = world.scaleWorld.city.buildings.filter(
      (placement) => workplaceTypes.has(placement.type)
    );
    expect(snapshot.businessPerformance.businesses.length).toBe(
      expectedWorkplaces.length
    );

    // Staffing and visit traffic match direct recounts; utilities and waste
    // match the system snapshots for each building.
    for (const row of snapshot.businessPerformance.businesses) {
      expect(row.staffedWorkers).toBe(
        world.populationSim.citizens.filter(
          (citizen) => citizen.workBuildingId === row.buildingId
        ).length
      );
      let expectedVisits = 0;
      for (const citizen of world.populationSim.citizens) {
        expectedVisits += world.populationSim
          .arrivalsOf(citizen.id)
          .filter((arrival) => arrival.buildingId === row.buildingId).length;
      }
      expect(row.recentVisits).toBe(expectedVisits);
      expect(row.operational).toBe(
        world.utilityNetwork.buildingOf(row.buildingId)?.operational ?? null
      );
      expect(row.wasteStored).toBe(
        world.wasteStorageSystem.storageOf(row.buildingId)?.total ?? null
      );
    }

    // Supply-chain nodes cover the material kinds and carry the same
    // staffing and utility truth as the business rows.
    const supplyTypes = new Set(["factory", "warehouse", "grocery"]);
    expect(snapshot.supplyChains.nodes.length).toBe(
      world.scaleWorld.city.buildings.filter((placement) =>
        supplyTypes.has(placement.type)
      ).length
    );
    for (const node of snapshot.supplyChains.nodes) {
      const business = snapshot.businessPerformance.businesses.find(
        (row) => row.buildingId === node.buildingId
      );
      expect(business).toBeDefined();
      expect(node.staffedWorkers).toBe(business?.staffedWorkers);
      expect(node.operational).toBe(business?.operational);
    }

    // Vehicle rows mirror the registered shuttles with their live state.
    const vehicleIds = world.vehicleSystem.listVehicleIds();
    expect(snapshot.supplyChains.vehicles.length).toBe(vehicleIds.length);
    for (const row of snapshot.supplyChains.vehicles) {
      expect(vehicleIds).toContain(row.id);
      expect(row.state).toBe(
        world.vehicleSystem.vehicleOf(row.id)?.state ?? ""
      );
    }
  });

  it("is a pure read: repeated reads agree and nothing mutates entities", () => {
    const a = readEconomicObservatory(world);
    const b = readEconomicObservatory(world);
    expect(a.tick).toBe(b.tick);
    expect(a).toEqual(b);

    // Mutating a returned snapshot never reaches the simulation.
    const firstDistrict = a.resourceCirculation.districts[0] as {
      wasteStored: number;
    };
    if (firstDistrict !== undefined) {
      firstDistrict.wasteStored = -1;
    }
    const after = readEconomicObservatory(world);
    expect(after).toEqual(b);
  });
});
