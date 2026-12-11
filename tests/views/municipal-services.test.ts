import { describe, expect, it } from "vitest";
import { createLiveWorld, type LiveWorld } from "../../src/sim/live-world.js";
import { CleanlinessSystem } from "../../src/sim/environment/cleanliness/index.js";
import { UtilityNetwork } from "../../src/sim/municipal/utilities/index.js";
import { WasteStorageSystem } from "../../src/sim/waste/storage/index.js";
import {
  buildMunicipalServicesPanel,
  readMunicipalServices,
} from "../../src/views/municipal-services/index.js";

// A small seeded live world: enough generated placements, storage, and
// utility registrations to exercise the read model cheaply without a DOM.
const world = createLiveWorld({ seed: 7, population: 8 });

/**
 * A world whose municipal systems hold nothing: no storage, no utility
 * registrations, no cleanliness districts. Every reading must stay valid —
 * zeros and "none" rows rather than errors.
 */
function worldWithoutMunicipalSystems(): LiveWorld {
  const bare = createLiveWorld({ seed: 7, population: 8 });
  return {
    ...bare,
    wasteStorageSystem: new WasteStorageSystem(),
    utilityNetwork: new UtilityNetwork(),
    cleanlinessSystem: new CleanlinessSystem(new WasteStorageSystem()),
  };
}

describe("municipal services read model", () => {
  it("agrees with direct sim queries on containers, supplies, and cleanliness", () => {
    const snapshot = readMunicipalServices(world);

    // Every listed container appears exactly once per registry, and its
    // figures match the waste ledger's own snapshot for that container.
    const storageIds = [...world.wasteStorageSystem.listBuildingStorageIds()];
    const binIds = [...world.wasteStorageSystem.listPublicBinIds()];
    expect(snapshot.waste.containers.length).toBe(
      storageIds.length + binIds.length
    );
    for (const row of snapshot.waste.containers) {
      const state =
        row.kind === "building-storage"
          ? world.wasteStorageSystem.storageOf(row.containerId)
          : world.wasteStorageSystem.binOf(row.containerId);
      expect(state).not.toBeNull();
      expect(row.total).toBe(state?.total);
      expect(row.capacity).toBe(state?.capacity);
      expect(row.refusedUnits).toBe(state?.refusedUnits);
    }
    expect(snapshot.waste.buildingStorageCount).toBe(storageIds.length);
    expect(snapshot.waste.publicBinCount).toBe(binIds.length);
    expect(snapshot.waste.totalHeld).toBe(
      snapshot.waste.containers.reduce((sum, c) => sum + c.total, 0)
    );

    // The utility rows carry the network's own supply snapshots unchanged.
    expect(snapshot.utilities.supplies.map((s) => s.utilityId)).toEqual([
      "electricity",
      "water",
    ]);
    for (const row of snapshot.utilities.supplies) {
      const supply = world.utilityNetwork.supplyOf(
        row.utilityId === "electricity" ? "electricity" : "water"
      );
      expect(supply).not.toBeNull();
      expect(row.capacity).toBe(supply?.capacity);
      expect(row.available).toBe(supply?.available);
      expect(row.unmetDemand).toBe(supply?.unmetDemand);
      expect(row.availability).toBe(supply?.availability);
    }
    expect(snapshot.utilities.registeredBuildings).toBe(
      world.utilityNetwork.allBuildings().length
    );
    expect(snapshot.utilities.outages).toEqual([]);
    expect(snapshot.utilities.activeOutages).toEqual([]);

    // Environment rows mirror the cleanliness system district by district.
    const districtIds = [...world.cleanlinessSystem.listDistrictIds()];
    expect(snapshot.environment.districts.length).toBe(districtIds.length);
    for (const row of snapshot.environment.districts) {
      const district = world.cleanlinessSystem.districtOf(row.districtId);
      expect(district).not.toBeNull();
      expect(row.cleanliness).toBe(district?.cleanliness);
      expect(row.wasteHeld).toBe(district?.wasteHeld);
      expect(row.containerCount).toBe(district?.containerIds.length);
    }
    expect(snapshot.environment.cityCleanliness).toBe(
      world.cleanlinessSystem.cityCleanliness()
    );
  });

  it("reads full coverage while every building is operational and refusing nothing", () => {
    const snapshot = readMunicipalServices(world);
    expect(snapshot.coverage.districts.length).toBeGreaterThan(0);
    for (const row of snapshot.coverage.districts) {
      expect(row.buildingCount).toBeGreaterThan(0);
      expect(row.coveredBuildings).toBe(row.buildingCount);
      expect(row.coverage).toBe(1);
      expect(row.uncovered).toBe(false);
    }
    expect(snapshot.coverage.uncoveredDistricts).toEqual([]);
  });

  it("renders valid zero-state readings when no municipal system holds anything", () => {
    const snapshot = readMunicipalServices(worldWithoutMunicipalSystems());
    expect(snapshot.waste.containers).toEqual([]);
    expect(snapshot.waste.totalHeld).toBe(0);
    expect(snapshot.waste.overflowingContainers).toEqual([]);
    expect(snapshot.utilities.registeredBuildings).toBe(0);
    expect(snapshot.utilities.nonOperationalBuildings).toBe(0);
    expect(snapshot.environment.districts).toEqual([]);
    expect(snapshot.environment.cityCleanliness).toBe(100);
    // Placements still exist, but nothing covers them: every district reads
    // uncovered instead of dividing by zero.
    expect(snapshot.coverage.districts.length).toBeGreaterThan(0);
    expect(snapshot.coverage.uncoveredDistricts.length).toBe(
      snapshot.coverage.districts.length
    );

    const model = buildMunicipalServicesPanel(snapshot);
    expect(model.title).toBe("Municipal Services");
    for (const section of [
      model.waste,
      model.utilities,
      model.environment,
      model.coverage,
    ]) {
      expect(section.length).toBeGreaterThan(0);
      for (const row of section) {
        expect(typeof row.label).toBe("string");
        expect(typeof row.value).toBe("string");
      }
    }
    const wasteText = model.waste.map((r) => r.value).join(" ");
    expect(wasteText).toContain("none");
    expect(model.environment.map((r) => r.value).join(" ")).toContain(
      "fully clean"
    );
    expect(model.coverage.map((r) => r.value).join(" ")).toContain(
      "no service reaches this district"
    );
  });

  it("shows the registered waste shuttle among the collection rows", () => {
    const snapshot = readMunicipalServices(world);
    const wasteShuttles = world.vehicleSystem
      .listVehicleIds()
      .map((id) => world.vehicleSystem.vehicleOf(id))
      .filter((v) => v !== null && v.purpose === "waste");
    expect(snapshot.waste.shuttles.length).toBe(wasteShuttles.length);
    for (const row of snapshot.waste.shuttles) {
      const vehicle = world.vehicleSystem.vehicleOf(row.id);
      expect(vehicle).not.toBeNull();
      expect(row.state).toBe(vehicle?.state);
      expect(row.position).toEqual(vehicle?.position);
      expect(row.destination).toEqual(vehicle?.destination);
    }
  });
});

describe("municipal services panel", () => {
  it("builds four distinct sections with the shared view title", () => {
    const model = buildMunicipalServicesPanel(readMunicipalServices(world));
    expect(model.title).toBe("Municipal Services");
    expect(model.subtitle).toContain("containers");
    expect(model.waste.length).toBeGreaterThan(0);
    expect(model.utilities.length).toBeGreaterThanOrEqual(3);
    expect(model.environment.length).toBeGreaterThanOrEqual(2);
    expect(model.coverage.length).toBeGreaterThan(0);

    // Section identities stay distinct: waste mentions storage/shuttle,
    // utilities mention capacity lines, coverage mentions buildings covered.
    const wasteText = model.waste.map((r) => `${r.label}${r.value}`).join(" ");
    expect(wasteText).toMatch(/storage|bin|shuttle/i);
    const utilityText = model.utilities
      .map((r) => `${r.label}${r.value}`)
      .join(" ");
    expect(utilityText).toMatch(/capacity|available/i);
    const coverageText = model.coverage
      .map((r) => `${r.label}${r.value}`)
      .join(" ");
    expect(coverageText).toMatch(/covered/i);
  });

  it("surfaces an active utility outage in the panel rows", () => {
    const outageWorld = createLiveWorld({ seed: 7, population: 8 });
    outageWorld.utilityNetwork.triggerOutage("water", 0);
    // A long advance so each building's carry accumulates into whole demanded
    // units; with supply zero during the outage those become unmet demand.
    outageWorld.utilityNetwork.advance(60);

    const snapshot = readMunicipalServices(outageWorld);
    expect(snapshot.utilities.activeOutages).toEqual(["water"]);
    const water = snapshot.utilities.supplies.find(
      (s) => s.utilityId === "water"
    );
    expect(water?.available).toBe(0);
    expect(water?.availability).toBeLessThan(1);

    const model = buildMunicipalServicesPanel(snapshot);
    const text = model.utilities.map((r) => `${r.label}:${r.value}`).join("\n");
    expect(text).toContain("Active outage");
    expect(text).toContain("water");
  });
});
