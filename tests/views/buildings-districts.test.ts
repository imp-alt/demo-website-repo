import { describe, expect, it } from "vitest";
import { createLiveWorld } from "../../src/sim/live-world.js";
import type { Position } from "../../src/core/types/index.js";
import {
  buildBuildingsDistrictsPanel,
  ENTRANCE_PRESENCE_RADIUS,
  readBuildingsDistricts,
  selectBuilding,
  selectDistrict,
  type BuildingReadout,
} from "../../src/views/buildings-districts/index.js";

// A small seeded live world: enough districts and buildings to exercise the
// read model cheaply without a DOM.
const world = createLiveWorld({ seed: 7, population: 8 });

/** The occupancy the shared view promises: citizens within radius of the door. */
function expectedPresenceAt(buildingId: string): number {
  const building = world.scaleWorld.buildings.find(
    (candidate) => candidate.id === buildingId
  );
  if (building === undefined) {
    throw new Error(`no building ${buildingId}`);
  }
  return world.populationSim.citizens.filter((citizen) => {
    const dx = citizen.position.x - building.entryPoint.x;
    const dz = citizen.position.z - building.entryPoint.z;
    return dx * dx + dz * dz <= ENTRANCE_PRESENCE_RADIUS ** 2;
  }).length;
}

describe("buildings and districts read model", () => {
  it("reports each district's schedule band, openness, and level for the hour", () => {
    const snapshot = readBuildingsDistricts(world, 12);

    const oldTown = selectDistrict(snapshot, "old-town");
    expect(oldTown).not.toBeNull();
    // Residential profile: midday is "quiet daytime", open, level 0.3.
    expect(oldTown?.activity).toBe("quiet daytime");
    expect(oldTown?.open).toBe(true);
    expect(oldTown?.level).toBe(0.3);

    const market = selectDistrict(snapshot, "market-district");
    expect(market).not.toBeNull();
    // Commercial profile: midday is "midday rush", the peak band.
    expect(market?.activity).toBe("midday rush");
    expect(market?.level).toBe(1);
    expect(market?.open).toBe(true);

    const closed = readBuildingsDistricts(world, 3);
    const marketAtNight = selectDistrict(closed, "market-district");
    // Commercial trade shuts overnight.
    expect(marketAtNight?.activity).toBe("shutters down");
    expect(marketAtNight?.open).toBe(false);
  });

  it("derives per-building presence from citizen positions and tracks steps", () => {
    const snapshot = readBuildingsDistricts(world, 12);

    // Every building's count matches an independent pass over citizen
    // positions — the model derives presence, it does not invent it.
    for (const building of snapshot.buildings.slice(0, 25)) {
      expect(building.citizensAtEntrance).toBe(expectedPresenceAt(building.id));
    }

    // Spawned residents stand at their home doors, so homes read non-empty.
    const homeId = world.populationSim.citizens[0]?.homeBuildingId ?? null;
    expect(homeId).not.toBeNull();
    if (homeId !== null) {
      expect(
        selectBuilding(snapshot, homeId)?.citizensAtEntrance
      ).toBeGreaterThan(0);
    }

    // Move one citizen onto another building's doorstep; the next read must
    // follow the new shared-sim truth.
    const target = snapshot.buildings[snapshot.buildings.length - 1];
    expect(target).toBeDefined();
    if (target === undefined) return;
    const targetEntity = world.scaleWorld.buildings.find(
      (candidate) => candidate.id === target.id
    );
    const citizen = world.populationSim.citizens[0];
    if (citizen !== undefined && targetEntity !== undefined) {
      const mutable = citizen as { position: Position };
      mutable.position = { ...targetEntity.entryPoint };
      const moved = readBuildingsDistricts(world, 12);
      expect(selectBuilding(moved, target.id)?.citizensAtEntrance).toBe(
        expectedPresenceAt(target.id)
      );
      expect(
        selectBuilding(moved, target.id)?.citizensAtEntrance
      ).toBeGreaterThanOrEqual(1);
    }

    // One simulation tick keeps the derivation consistent with positions.
    world.stepTick(1, 12, { x: 0, y: 0, z: 0 });
    const stepped = readBuildingsDistricts(world, 12);
    const sample = stepped.buildings[0];
    expect(sample?.citizensAtEntrance).toBe(
      expectedPresenceAt(sample?.id ?? "")
    );
  });

  it("reports stored stock from the wired waste storage and null for unknown ids", () => {
    const building = world.scaleWorld.city.buildings[0];
    expect(building).toBeDefined();
    if (building === undefined) return;

    const deposited = world.wasteStorageSystem.deposit(building.id, 12);
    expect(deposited?.accepted).toBe(12);

    const snapshot = readBuildingsDistricts(world, 9);
    const readout = selectBuilding(snapshot, building.id);
    expect(readout?.storage?.total).toBe(12);
    expect(readout?.storage?.capacity).toBeGreaterThan(0);

    // Unknown ids resolve to null instead of fabricated state.
    expect(selectBuilding(snapshot, "no-such-building")).toBeNull();
    expect(selectDistrict(snapshot, "no-such-district")).toBeNull();
    expect(world.wasteStorageSystem.storageOf("no-such-building")).toBeNull();
  });

  it("is a pure read: repeated reads agree and nothing mutates entities", () => {
    const a = readBuildingsDistricts(world, 17.5);
    const b = readBuildingsDistricts(world, 17.5);
    expect(a.hour).toBe(17.5);
    expect(a.buildings.map((row) => [row.id, row.citizensAtEntrance])).toEqual(
      b.buildings.map((row) => [row.id, row.citizensAtEntrance])
    );
    // The snapshot copies entity data; mutating a readout never reaches the sim.
    const first = a.buildings[0] as BuildingReadout & { capacity: number };
    const before = world.scaleWorld.buildings[0]?.capacity;
    first.capacity = -1;
    expect(world.scaleWorld.buildings[0]?.capacity).toBe(before);
  });
});

describe("buildings and districts panel model", () => {
  it("renders detail, schedules with the current band marked, and selectable buildings", () => {
    const snapshot = readBuildingsDistricts(world, 12);
    const building = snapshot.buildings[0];
    expect(building).toBeDefined();
    if (building === undefined) return;

    const model = buildBuildingsDistrictsPanel(snapshot, building.id);
    expect(model.title).toBe("Buildings and Districts");
    expect(model.subtitle).toContain("hour 12:00");

    expect(model.buildingDetail).not.toBeNull();
    const labels = model.buildingDetail?.rows.map((row) => row.label) ?? [];
    expect(labels).toContain("Type");
    expect(labels).toContain("District");
    expect(labels).toContain("Capacity");
    expect(labels).toContain("Stored stock");

    // Every district gets an activity row and a schedule row.
    expect(model.districtActivity).toHaveLength(snapshot.districts.length);
    expect(model.schedules).toHaveLength(snapshot.districts.length);
    const scheduleText = model.schedules.map((row) => row.value).join(" ");
    // Bands tile the day, and exactly the band active at hour 12 is marked.
    expect(scheduleText).toContain("← now");
    expect(scheduleText.match(/← now/g)).toHaveLength(
      snapshot.districts.length
    );

    // The building list mirrors the snapshot with one selected row.
    expect(model.buildings).toHaveLength(snapshot.buildings.length);
    expect(
      model.buildings.filter((item) => item.selected).map((item) => item.id)
    ).toEqual([building.id]);

    // An unknown selection describes nothing rather than guessing.
    const missing = buildBuildingsDistrictsPanel(snapshot, "no-such-building");
    expect(missing.buildingDetail).toBeNull();
  });
});
