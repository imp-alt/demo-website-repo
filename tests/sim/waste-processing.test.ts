import { describe, it, expect } from "vitest";
import type { Position } from "../../src/core/types/index.js";
import { WasteStorageSystem } from "../../src/sim/waste/storage/index.js";
import {
  WasteCollectionSystem,
  type CollectionRoute,
} from "../../src/sim/waste/collection/index.js";
import { WasteProcessingSystem } from "../../src/sim/waste/processing/index.js";

/**
 * A one-building scenario: building-1 holds `deposited` units of
 * waste, one route runs building-1 → the processing plant, traveled
 * by one truck, and the plant is registered for processing at
 * `rate` units per simulated second.
 */
function setup(
  deposited = 10,
  rate = 2
): {
  storage: WasteStorageSystem;
  collection: WasteCollectionSystem;
  processing: WasteProcessingSystem;
} {
  const storage = new WasteStorageSystem();
  storage.registerBuildingStorage("building-1", 50);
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
        position: { x: 0, y: 0, z: 0 } satisfies Position,
        role: "collection",
      },
      {
        targetId: "plant-1",
        position: { x: 0, y: 0, z: 20 } satisfies Position,
        role: "processing",
      },
    ],
  };
  collection.defineRoute(route);
  collection.registerVehicle("truck-1", "route-1", 10, 30);

  const processing = new WasteProcessingSystem(collection);
  processing.registerFacility("plant-1", rate);
  return { storage, collection, processing };
}

describe("waste processing (headless)", () => {
  it("processes the waste collection delivers, freeing capacity as it consumes", () => {
    const { storage, collection, processing } = setup();

    // The truck delivers the 10 units building-1 held.
    collection.advance(5);
    const delivered = collection.processingOf("plant-1");
    expect(delivered?.stored).toBe(10);
    expect(delivered?.received).toBe(10);

    // Processing consumes rate × dt: 2 units/s × 2 s = 4 units.
    processing.advance(2);
    const mid = processing.processingOf("plant-1");
    expect(mid?.stored).toBe(6);
    expect(mid?.processed).toBe(4);
    // The delivery counter stays cumulative.
    expect(mid?.received).toBe(10);
    expect(mid?.stored).toBeLessThanOrEqual(mid?.capacity ?? 0);

    // A duration longer than the buffer consumes exactly what is
    // stored — never more, never below zero.
    processing.advance(10);
    const drained = processing.processingOf("plant-1");
    expect(drained?.stored).toBe(0);
    expect(drained?.processed).toBe(10);

    // The loop repeats: waste deposited later is collected,
    // delivered, and processed again.
    storage.deposit("building-1", 5);
    collection.advance(5);
    processing.advance(2);
    const repeat = processing.processingOf("plant-1");
    expect(repeat?.received).toBe(15);
    expect(repeat?.stored).toBe(1);
    expect(repeat?.processed).toBe(14);
  });

  it("keeps overflow visible: a full facility refuses unload until processing drains it", () => {
    const storage = new WasteStorageSystem();
    storage.registerBuildingStorage("building-1", 50);
    storage.deposit("building-1", 10);

    const collection = new WasteCollectionSystem(storage);
    collection.registerProcessingFacility("plant-1", 4);
    collection.defineRoute({
      routeId: "route-1",
      stops: [
        {
          targetId: "building-1",
          position: { x: 0, y: 0, z: 0 } satisfies Position,
          role: "collection",
        },
        {
          targetId: "plant-1",
          position: { x: 0, y: 0, z: 20 } satisfies Position,
          role: "processing",
        },
      ],
    });
    collection.registerVehicle("truck-1", "route-1", 10, 10);

    collection.advance(5);

    // The facility took its 4 units; the remaining 6 stay visible
    // aboard the truck — collected waste is never silently lost.
    const first = collection.processingOf("plant-1");
    expect(first?.stored).toBe(4);
    expect(first?.received).toBe(4);
    expect(first?.stored).toBeLessThanOrEqual(first?.capacity ?? 0);
    expect(collection.vehicleOf("truck-1")?.cargo).toBe(6);

    // Processing drains the buffer, freeing capacity.
    const processing = new WasteProcessingSystem(collection);
    processing.registerFacility("plant-1", 2);
    processing.advance(2);
    expect(processing.processingOf("plant-1")?.stored).toBe(0);
    expect(processing.processingOf("plant-1")?.processed).toBe(4);

    // The next delivery unloads into the freed capacity; the excess
    // above it stays aboard the truck, visible.
    storage.deposit("building-1", 2);
    collection.advance(5);
    const second = collection.processingOf("plant-1");
    expect(second?.stored).toBe(4);
    expect(second?.received).toBe(8);
    expect(second?.stored).toBeLessThanOrEqual(second?.capacity ?? 0);
    expect(collection.vehicleOf("truck-1")?.cargo).toBe(4);
  });

  it("refuses invalid inputs without changing any state", () => {
    const { collection, processing } = setup();

    // Invalid registrations are refused: nothing appears, and a
    // re-registration changes nothing.
    processing.registerFacility("", 1);
    processing.registerFacility("plant-unknown", 1);
    processing.registerFacility("plant-2", 0);
    processing.registerFacility("plant-2", -1);
    processing.registerFacility("plant-2", Number.NaN);
    processing.registerFacility("plant-2", Number.POSITIVE_INFINITY);
    processing.registerFacility("plant-1", 99);
    expect(processing.listFacilityIds()).toEqual(["plant-1"]);
    expect(processing.processingOf("plant-1")?.rate).toBe(2);

    // Invalid advance durations consume nothing.
    processing.advance(-1);
    processing.advance(Number.NaN);
    processing.advance(Number.POSITIVE_INFINITY);
    processing.advance(0);
    expect(processing.processingOf("plant-1")?.processed).toBe(0);
    expect(collection.processingOf("plant-1")?.stored).toBe(0);

    // Unknown ids and facilities not registered for processing read
    // as null.
    expect(processing.processingOf("nope")).toBeNull();
    collection.registerProcessingFacility("plant-2", 50);
    expect(processing.processingOf("plant-2")).toBeNull();

    // Snapshots are read-only copies: mutating one never changes
    // state.
    collection.advance(5);
    const snapshot = processing.processingOf("plant-1")!;
    (snapshot as { stored: number }).stored = 999;
    (snapshot as { processed: number }).processed = 999;
    expect(processing.processingOf("plant-1")?.stored).toBe(10);
    expect(processing.processingOf("plant-1")?.processed).toBe(0);
  });

  it("never consumes more than the facility buffer holds", () => {
    const storage = new WasteStorageSystem();
    storage.registerBuildingStorage("building-1", 50);
    storage.deposit("building-1", 3);

    const collection = new WasteCollectionSystem(storage);
    collection.registerProcessingFacility("plant-1", 100);
    collection.defineRoute({
      routeId: "route-1",
      stops: [
        {
          targetId: "building-1",
          position: { x: 0, y: 0, z: 0 } satisfies Position,
          role: "collection",
        },
        {
          targetId: "plant-1",
          position: { x: 0, y: 0, z: 20 } satisfies Position,
          role: "processing",
        },
      ],
    });
    collection.registerVehicle("truck-1", "route-1", 10, 30);

    collection.advance(5);

    // A rate far above the buffer consumes exactly the 3 stored
    // units in one advance — the facility never goes below zero.
    const processing = new WasteProcessingSystem(collection);
    processing.registerFacility("plant-1", 1_000_000);
    processing.advance(1);

    const state = processing.processingOf("plant-1");
    expect(state?.stored).toBe(0);
    expect(state?.processed).toBe(3);
    expect(state?.received).toBe(3);
  });
});
