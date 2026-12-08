import { describe, it, expect } from "vitest";
import type { Position } from "../../src/core/types/index.js";
import { WasteStorageSystem } from "../../src/sim/waste/storage/index.js";
import {
  WasteCollectionSystem,
  type CollectionRoute,
} from "../../src/sim/waste/collection/index.js";

/**
 * A two-building scenario: building-1 holds `deposited` units of waste,
 * building-2 is empty, and one route runs building-1 → building-2 →
 * the processing plant, traveled by one truck.
 */
function setup(deposited = 10): {
  storage: WasteStorageSystem;
  collection: WasteCollectionSystem;
} {
  const storage = new WasteStorageSystem();
  storage.registerBuildingStorage("building-1", 50);
  storage.registerBuildingStorage("building-2", 50);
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
        targetId: "building-2",
        position: { x: 0, y: 0, z: 20 } satisfies Position,
        role: "collection",
      },
      {
        targetId: "plant-1",
        position: { x: 0, y: 0, z: 40 } satisfies Position,
        role: "processing",
      },
    ],
  };
  collection.defineRoute(route);
  collection.registerVehicle("truck-1", "route-1", 10, 30);
  return { storage, collection };
}

describe("waste collection (headless)", () => {
  it("collects only from containers that hold waste and delivers it to processing", () => {
    const { storage, collection } = setup();

    // 10 units/s × 10 s = 100 units of travel: the whole 40-unit route.
    collection.advance(10);

    // The truck collected exactly the 10 units building-1 held; the
    // empty building-2 contributed nothing.
    expect(storage.storageOf("building-1")?.total).toBe(0);
    expect(storage.storageOf("building-2")?.total).toBe(0);

    const plant = collection.processingOf("plant-1");
    expect(plant?.received).toBe(10);
    expect(plant?.stored).toBe(10);
    expect(plant?.stored).toBeLessThanOrEqual(plant?.capacity ?? 0);

    const truck = collection.vehicleOf("truck-1");
    expect(truck?.cargo).toBe(0);
    expect(truck?.state).toBe("idle");
    expect(truck?.stopIndex).toBe(2);

    // The loop repeats: waste deposited after the first run is
    // collected and delivered on the next dispatch.
    storage.deposit("building-1", 5);
    collection.advance(10);
    expect(storage.storageOf("building-1")?.total).toBe(0);
    expect(collection.processingOf("plant-1")?.received).toBe(15);
    expect(collection.vehicleOf("truck-1")?.cargo).toBe(0);
  });

  it("never dispatches a truck when no stop on its route holds waste", () => {
    const { storage, collection } = setup(0);

    collection.advance(10);

    const truck = collection.vehicleOf("truck-1");
    expect(truck?.state).toBe("idle");
    expect(truck?.stopIndex).toBe(0);
    expect(truck?.position).toEqual({ x: 0, y: 0, z: 0 } satisfies Position);
    expect(truck?.cargo).toBe(0);
    expect(collection.processingOf("plant-1")?.received).toBe(0);
    expect(storage.storageOf("building-1")?.total).toBe(0);
    expect(storage.storageOf("building-2")?.total).toBe(0);
  });

  it("bounds collection by the truck's cargo capacity", () => {
    const storage = new WasteStorageSystem();
    storage.registerBuildingStorage("building-1", 50);
    storage.deposit("building-1", 25);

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
    collection.registerVehicle("truck-1", "route-1", 10, 10);

    collection.advance(10);

    // The truck took only what fits: 10 units collected, delivered,
    // and 15 units left in the building's storage.
    expect(storage.storageOf("building-1")?.total).toBe(15);
    expect(collection.processingOf("plant-1")?.received).toBe(10);
    expect(collection.vehicleOf("truck-1")?.cargo).toBe(0);
  });

  it("keeps waste above a full facility's capacity aboard the truck, visible, never lost", () => {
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

    collection.advance(10);

    // The facility took its 4 units; the remaining 6 stay visible
    // aboard the truck — collected waste is never silently lost.
    const plant = collection.processingOf("plant-1");
    expect(plant?.stored).toBe(4);
    expect(plant?.received).toBe(4);
    expect(plant?.stored).toBeLessThanOrEqual(plant?.capacity ?? 0);
    expect(collection.vehicleOf("truck-1")?.cargo).toBe(6);
    expect(storage.storageOf("building-1")?.total).toBe(0);
  });

  it("refuses invalid inputs without changing any state", () => {
    const { collection } = setup();

    // Invalid advance durations change nothing: the truck stays put.
    collection.advance(-1);
    collection.advance(Number.NaN);
    collection.advance(Number.POSITIVE_INFINITY);
    expect(collection.vehicleOf("truck-1")?.state).toBe("idle");
    expect(collection.vehicleOf("truck-1")?.position).toEqual({
      x: 0,
      y: 0,
      z: 0,
    } satisfies Position);

    // Invalid registrations are refused: nothing appears.
    collection.registerProcessingFacility("", 10);
    collection.registerProcessingFacility("plant-2", 0);
    collection.registerProcessingFacility("plant-3", -5);
    collection.registerProcessingFacility("plant-4", Number.POSITIVE_INFINITY);
    expect(collection.listProcessingFacilityIds()).toEqual(["plant-1"]);

    collection.defineRoute({ routeId: "route-2", stops: [] });
    collection.defineRoute({
      routeId: "",
      stops: [
        {
          targetId: "building-1",
          position: { x: 0, y: 0, z: 0 },
          role: "collection",
        },
      ],
    });
    collection.defineRoute({
      routeId: "route-3",
      stops: [
        {
          targetId: "",
          position: { x: 0, y: 0, z: 0 },
          role: "collection",
        },
      ],
    });
    collection.defineRoute({
      routeId: "route-4",
      stops: [
        {
          targetId: "building-1",
          position: { x: 0, y: 0, z: 0 },
          role: "nowhere",
        },
      ],
    });
    expect(collection.listRouteIds()).toEqual(["route-1"]);

    collection.registerVehicle("truck-2", "route-1", -1, 10);
    collection.registerVehicle("truck-3", "route-1", 10, 0);
    collection.registerVehicle("truck-4", "unknown-route", 10, 10);
    expect(collection.listVehicleIds()).toEqual(["truck-1"]);

    // Unknown ids read as null.
    expect(collection.vehicleOf("nope")).toBeNull();
    expect(collection.processingOf("nope")).toBeNull();
    expect(collection.routeOf("nope")).toBeNull();

    // Snapshots are read-only copies: mutating one never changes state.
    const truck = collection.vehicleOf("truck-1");
    (truck?.position as Position).z = 999;
    expect(collection.vehicleOf("truck-1")?.position.z).toBe(0);
    const route = collection.routeOf("route-1");
    (route?.stops[0]?.position as Position).x = 999;
    expect(collection.routeOf("route-1")?.stops[0]?.position.x).toBe(0);
  });
});
