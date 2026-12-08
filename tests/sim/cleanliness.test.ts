import { describe, it, expect } from "vitest";
import { WasteStorageSystem } from "../../src/sim/waste/storage/index.js";
import {
  WasteCollectionSystem,
  type CollectionRoute,
} from "../../src/sim/waste/collection/index.js";
import {
  CleanlinessSystem,
  type DistrictCleanlinessState,
} from "../../src/sim/environment/cleanliness/index.js";

/**
 * A two-district scenario: building-1 and bin-1 serve district "north",
 * building-2 serves district "south". Both buildings start empty; the
 * helper deposits `deposited` units into building-1 when asked.
 */
function setup(deposited = 0): {
  storage: WasteStorageSystem;
  collection: WasteCollectionSystem;
  cleanliness: CleanlinessSystem;
} {
  const storage = new WasteStorageSystem();
  storage.registerBuildingStorage("building-1", 100);
  storage.registerBuildingStorage("building-2", 100);
  storage.registerPublicBin("bin-1", 100);
  if (deposited > 0) {
    storage.deposit("building-1", deposited);
  }

  const collection = new WasteCollectionSystem(storage);
  collection.registerProcessingFacility("plant-1", 100);
  const route: CollectionRoute = {
    routeId: "route-1",
    stops: [
      {
        targetId: "building-1",
        position: { x: 0, y: 0, z: 0 },
        role: "collection",
      },
      {
        targetId: "plant-1",
        position: { x: 10, y: 0, z: 0 },
        role: "processing",
      },
    ],
  };
  collection.defineRoute(route);
  collection.registerVehicle("truck-1", "route-1", 10, 100);

  const cleanliness = new CleanlinessSystem(storage);
  cleanliness.registerDistrict("north", ["building-1", "bin-1"]);
  cleanliness.registerDistrict("south", ["building-2"]);

  return { storage, collection, cleanliness };
}

describe("cleanliness (headless)", () => {
  it("drops district and city cleanliness as waste accumulates", () => {
    const { storage, cleanliness } = setup();
    storage.deposit("building-1", 20);

    // Every district starts fully clean; the city average is 100.
    expect(cleanliness.districtOf("north")?.cleanliness).toBe(100);
    expect(cleanliness.cityCleanliness()).toBe(100);

    // Advance while building-1 holds 20 units: north decays in
    // proportion to the held waste, south (empty) stays clean, so the
    // city average drops below 100.
    cleanliness.advance(10);
    const north = cleanliness.districtOf("north");
    expect(north?.cleanliness).toBeLessThan(100);
    expect(north?.wasteHeld).toBe(20);
    expect(cleanliness.districtOf("south")?.cleanliness).toBe(100);
    expect(cleanliness.cityCleanliness()).toBeLessThan(100);

    // More held waste means a faster drop, never a slower one.
    const { storage: storage2, cleanliness: clean2 } = setup(40);
    clean2.advance(10);
    expect(clean2.districtOf("north")!.cleanliness).toBeLessThan(
      north!.cleanliness
    );
    expect(storage2.storageOf("building-1")?.total).toBe(40);
  });

  it("rises back with collection: withdrawal restores cleanliness", () => {
    const { storage, collection, cleanliness } = setup(20);

    // Let the waste drive cleanliness down first.
    cleanliness.advance(20);
    const dirty = cleanliness.districtOf("north")!.cleanliness;
    expect(dirty).toBeLessThan(100);

    // Collection withdraws the waste from building-1 (the truck travels
    // its route, then unloads at the plant).
    collection.advance(1);
    collection.advance(10);
    expect(storage.storageOf("building-1")?.total).toBe(0);

    // With the containers empty, advancing recovers cleanliness toward
    // fully clean — the metric rose because collection removed the
    // waste, visibly.
    cleanliness.advance(20);
    const recovered = cleanliness.districtOf("north")!.cleanliness;
    expect(recovered).toBeGreaterThan(dirty);
    expect(recovered).toBeLessThanOrEqual(100);
    expect(cleanliness.cityCleanliness()).toBeGreaterThan((dirty + 100) / 2);
  });

  it("stays clamped at 0 and 100", () => {
    const { storage, cleanliness } = setup();
    storage.deposit("building-1", 100);

    // Far more decay than the scale allows: north bottoms out at 0.
    cleanliness.advance(10_000);
    expect(cleanliness.districtOf("north")?.cleanliness).toBe(0);

    // Emptying the containers and advancing far enough tops out at 100.
    storage.withdraw("building-1", 100);
    cleanliness.advance(10_000);
    expect(cleanliness.districtOf("north")?.cleanliness).toBe(100);
    expect(cleanliness.cityCleanliness()).toBeLessThanOrEqual(100);
  });

  it("keeps container-free districts clean and an empty city vacuously clean", () => {
    const storage = new WasteStorageSystem();
    const cleanliness = new CleanlinessSystem(storage);
    expect(cleanliness.cityCleanliness()).toBe(100);
    expect(cleanliness.listDistrictIds()).toEqual([]);

    cleanliness.registerDistrict("empty", []);
    storage.registerPublicBin("bin-x", 50);
    storage.deposit("bin-x", 30);
    cleanliness.advance(100);
    // A district with no containers holds no waste and stays fully clean.
    expect(cleanliness.districtOf("empty")?.cleanliness).toBe(100);
    expect(cleanliness.cityCleanliness()).toBe(100);
  });

  it("refuses invalid inputs without changing any state", () => {
    const { storage, cleanliness } = setup(20);
    storage.deposit("bin-1", 5);

    // Empty ids, non-array lists, and empty entries: all refused.
    cleanliness.registerDistrict("", ["building-1"]);
    cleanliness.registerDistrict("bad-1", "building-1" as unknown as string[]);
    cleanliness.registerDistrict("bad-2", [""]);
    cleanliness.registerDistrict("bad-3", [42 as unknown as string]);
    expect(cleanliness.listDistrictIds()).toEqual(["north", "south"]);

    // Negative, zero-beyond, and non-finite durations: all refused, so
    // the dropped state is untouched.
    const before = cleanliness.districtOf("north")!.cleanliness;
    cleanliness.advance(-1);
    cleanliness.advance(Number.NaN);
    cleanliness.advance(Number.POSITIVE_INFINITY);
    expect(cleanliness.districtOf("north")!.cleanliness).toBe(before);

    // Unknown districts have no state.
    expect(cleanliness.districtOf("nope")).toBeNull();

    // Re-registering replaces the container list but keeps cleanliness.
    cleanliness.registerDistrict("north", ["bin-1"]);
    expect(cleanliness.districtOf("north")?.cleanliness).toBe(before);
    expect(cleanliness.districtOf("north")?.containerIds).toEqual(["bin-1"]);
    expect(cleanliness.districtOf("north")?.wasteHeld).toBe(5);
  });

  it("returns snapshots that later state never changes", () => {
    const { storage, cleanliness } = setup(20);
    cleanliness.advance(10);

    const snapshot = cleanliness.districtOf(
      "north"
    ) as DistrictCleanlinessState;
    const heldAtSnapshot = snapshot.cleanliness;

    // Mutating the snapshot's container list (through a loose cast)
    // never changes the tracked district.
    const mutable = snapshot as { containerIds: string[] };
    mutable.containerIds.push("bin-1");
    expect(cleanliness.districtOf("north")?.containerIds).toEqual([
      "building-1",
      "bin-1",
    ]);

    // Later advances and deposits never change the earlier snapshot.
    storage.deposit("bin-1", 10);
    cleanliness.advance(50);
    expect(snapshot.cleanliness).toBe(heldAtSnapshot);
    expect(snapshot.wasteHeld).toBe(20);
    expect(cleanliness.districtOf("north")!.cleanliness).toBeLessThan(
      heldAtSnapshot
    );
  });
});
