import { describe, expect, it } from "vitest";
import { createLiveWorld } from "../../src/sim/live-world.js";
import { CleanlinessSystem } from "../../src/sim/environment/cleanliness/index.js";
import { UtilityNetwork } from "../../src/sim/municipal/utilities/index.js";
import { WasteStorageSystem } from "../../src/sim/waste/storage/index.js";
import type { LiveWorld } from "../../src/sim/live-world.js";
import {
  ChronicleSampler,
  buildCityChroniclePanel,
  readCityChronicle,
} from "../../src/views/city-chronicle/index.js";

// A small seeded live world: enough generated placements and utility
// registrations to exercise the read model cheaply without a DOM.
const world = createLiveWorld({ seed: 7, population: 8 });

/**
 * A world whose municipal systems hold nothing: no storage, no utility
 * registrations, no cleanliness districts. Every reading must stay valid —
 * neutral values rather than errors.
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

describe("city chronicle read model", () => {
  it("agrees with direct sim queries on availability, cleanliness, and congestion", () => {
    const snapshot = readCityChronicle(world);

    expect(snapshot.population).toBe(world.scaleWorld.citizens.length);
    expect(snapshot.cleanliness).toBe(
      world.cleanlinessSystem.cityCleanliness()
    );

    for (const utilityId of ["electricity", "water"] as const) {
      const supply = world.utilityNetwork.supplyOf(utilityId);
      const availability =
        utilityId === "electricity"
          ? snapshot.electricityAvailability
          : snapshot.waterAvailability;
      expect(supply).not.toBeNull();
      expect(availability).toBe(supply?.availability);
    }

    const traffic = world.trafficSystem.getCityTraffic();
    expect(snapshot.congestion).toBe(traffic.averageCongestion);
    expect(snapshot.activeOutages).toEqual([]);
    // No vehicles are aboard yet in a fresh world.
    expect(snapshot.busesWithRiders).toBe(0);
    expect(Number.isFinite(snapshot.tick)).toBe(true);
  });

  it("reads neutral zero-state figures when no municipal system holds anything", () => {
    const snapshot = readCityChronicle(worldWithoutMunicipalSystems());
    expect(snapshot.population).toBeGreaterThan(0);
    // Fully clean city and fully available (unregistered) grids.
    expect(snapshot.cleanliness).toBe(100);
    expect(snapshot.electricityAvailability).toBe(1);
    expect(snapshot.waterAvailability).toBe(1);
    expect(snapshot.activeOutages).toEqual([]);
    expect(Number.isFinite(snapshot.congestion)).toBe(true);

    // The panel over these readings stays valid, not an error state.
    const sampler = new ChronicleSampler();
    sampler.observe(snapshot);
    const model = buildCityChroniclePanel(sampler);
    expect(model.title).toBe("City Chronicle");
    expect(model.timeline.length).toBeGreaterThan(0);
    expect(model.incidents[0]?.value).toContain("nothing notable");
  });
});

describe("city chronicle sampler", () => {
  it("records one series point per observe and keeps sample indices aligned", () => {
    const sampler = new ChronicleSampler();
    const base = readCityChronicle(world);
    expect(sampler.latest()).toBeNull();
    expect(sampler.series("population")).toEqual([]);

    for (let i = 0; i < 4; i++) {
      sampler.observe({ ...base, tick: 10 + i });
    }
    expect(sampler.observedCount()).toBe(4);
    expect(sampler.history().length).toBe(4);
    for (const metric of [
      "population",
      "cleanliness",
      "electricityAvailability",
      "waterAvailability",
      "congestion",
      "busesWithRiders",
    ] as const) {
      const series = sampler.series(metric);
      expect(series.length).toBe(4);
      expect(series.map((p) => p.sample)).toEqual([0, 1, 2, 3]);
    }
    expect(sampler.latest()?.tick).toBe(13);
    expect(sampler.previous()?.tick).toBe(12);
    // Identical samples derive no incidents between them.
    expect(sampler.incidents()).toEqual([]);
  });

  it("stays bounded at its sample cap while keeping the newest observations", () => {
    const sampler = new ChronicleSampler(5);
    const base = readCityChronicle(world);
    for (let i = 0; i < 9; i++) {
      sampler.observe({ ...base, tick: i });
    }
    expect(sampler.observedCount()).toBe(9);
    expect(sampler.history().length).toBe(5);
    // Kept samples carry their true observed indices, oldest kept first.
    expect(sampler.series("population").map((p) => p.sample)).toEqual([
      4, 5, 6, 7, 8,
    ]);
    expect(sampler.latest()?.tick).toBe(8);
    expect(() => new ChronicleSampler(0)).toThrow(RangeError);
  });

  it("flags an outage opening and restoring as notable incidents", () => {
    const outageWorld = createLiveWorld({ seed: 7, population: 8 });
    const sampler = new ChronicleSampler();

    sampler.observe(readCityChronicle(outageWorld));
    outageWorld.utilityNetwork.triggerOutage("water", 0);
    outageWorld.utilityNetwork.advance(60);
    sampler.observe(readCityChronicle(outageWorld));

    const openIncidents = sampler.incidents();
    expect(openIncidents.length).toBe(1);
    expect(openIncidents[0]?.description).toContain("water");
    expect(openIncidents[0]?.description).toMatch(/went dark/i);

    outageWorld.utilityNetwork.restoreSupply("water", 60);
    outageWorld.utilityNetwork.advance(1);
    sampler.observe(readCityChronicle(outageWorld));

    const allIncidents = sampler.incidents();
    expect(allIncidents.length).toBe(2);
    expect(allIncidents[1]?.description).toMatch(/restored/i);
    expect(allIncidents[1]?.description).toContain("water");
  });

  it("flags sharp cleanliness drops and congestion spikes between samples", () => {
    const sampler = new ChronicleSampler();
    const base = {
      tick: 0,
      population: 8,
      cleanliness: 90,
      electricityAvailability: 1,
      waterAvailability: 1,
      congestion: 0.2,
      busesWithRiders: 0,
      activeOutages: [] as readonly string[],
    };
    sampler.observe(base);
    sampler.observe({ ...base, tick: 1, cleanliness: 80 });
    sampler.observe({ ...base, tick: 2, cleanliness: 79, congestion: 0.9 });

    const incidents = sampler.incidents();
    expect(incidents.length).toBe(2);
    expect(incidents[0]?.description).toMatch(/cleanliness fell 10 points/i);
    expect(incidents[1]?.description).toMatch(/congestion spiked/i);
  });
});

describe("city chronicle panel", () => {
  it("keeps timeline, trends, incidents, and changes sections distinct", () => {
    const sampler = new ChronicleSampler();
    const base = readCityChronicle(world);
    sampler.observe(base);
    sampler.observe({
      ...base,
      tick: base.tick + 1,
      population: base.population + 1,
      cleanliness: base.cleanliness - 8,
    });

    const model = buildCityChroniclePanel(sampler);
    expect(model.title).toBe("City Chronicle");
    expect(model.subtitle).toContain("observations");

    // Timeline: observed moments labelled by tick.
    const timelineText = model.timeline
      .map((r) => `${r.label}${r.value}`)
      .join("\n");
    expect(timelineText).toMatch(/Tick \d+/);
    expect(timelineText).toMatch(/residents/);

    // Trends: every tracked metric with a readable summary.
    expect(model.trends.length).toBeGreaterThanOrEqual(4);
    for (const trend of model.trends) {
      expect(typeof trend.label).toBe("string");
      expect(trend.values.length).toBe(2);
      expect(trend.summary).not.toBe("");
    }
    const trendLabels = model.trends.map((t) => t.label).join(" ");
    expect(trendLabels).toMatch(/Population/);
    expect(trendLabels).toMatch(/Cleanliness/);

    // Incidents: the cleanliness drop surfaced as a change event.
    const incidentText = model.incidents.map((r) => r.value).join("\n");
    expect(incidentText).toMatch(/cleanliness fell/i);

    // Changes: population delta expressed over time, not as status.
    const changeText = model.changes
      .map((r) => `${r.label}:${r.value}`)
      .join("\n");
    expect(changeText).toContain("Population:+1 residents");
    expect(changeText).toMatch(/Cleanliness:\u22128 points/);
    expect(changeText).toContain("Open outages");
  });

  it("renders a valid empty state before any observation", () => {
    const model = buildCityChroniclePanel(new ChronicleSampler());
    expect(model.title).toBe("City Chronicle");
    expect(model.timeline[0]?.label).toBe("No entries yet");
    for (const trend of model.trends) {
      expect(trend.values).toEqual([]);
      expect(trend.summary).toBe("no readings yet");
    }
    expect(model.incidents[0]?.label).toBe("No incidents");
    expect(model.changes[0]?.label).toBe("No baseline");
  });
});
