import { describe, it, expect } from "vitest";
import type { Position } from "../../src/core/types/index.js";
import { WasteStorageSystem } from "../../src/sim/waste/storage/index.js";
import {
  WasteCollectionSystem,
  type CollectionRoute,
} from "../../src/sim/waste/collection/index.js";
import { CleanlinessSystem } from "../../src/sim/environment/cleanliness/index.js";
import { UtilityNetwork } from "../../src/sim/municipal/utilities/index.js";
import {
  ServiceDisruptionSystem,
  type ServiceKind,
  type ServiceState,
} from "../../src/sim/municipal/disruption/index.js";

const CONTAINER_IDS = ["bin-north", "home-a", "shop-b", "bin-south"] as const;

/**
 * The systemic demonstration world: four waste containers across two
 * districts served by one collection route and truck, a processing
 * facility at the route's end, and two buildings on the electricity
 * and water network. Three municipal services are registered: the
 * waste-collection service, the city power (electricity) service, and
 * the city water service.
 */
function setup() {
  const storage = new WasteStorageSystem();
  storage.registerBuildingStorage("home-a", 60);
  storage.registerBuildingStorage("shop-b", 60);
  storage.registerPublicBin("bin-north", 40);
  storage.registerPublicBin("bin-south", 40);

  const collection = new WasteCollectionSystem(storage);
  collection.registerProcessingFacility("plant-1", 200);
  const route: CollectionRoute = {
    routeId: "route-1",
    stops: [
      {
        targetId: "bin-north",
        position: { x: 0, y: 0, z: 0 } satisfies Position,
        role: "collection",
      },
      {
        targetId: "home-a",
        position: { x: 0, y: 0, z: 10 } satisfies Position,
        role: "collection",
      },
      {
        targetId: "shop-b",
        position: { x: 0, y: 0, z: 20 } satisfies Position,
        role: "collection",
      },
      {
        targetId: "bin-south",
        position: { x: 0, y: 0, z: 30 } satisfies Position,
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
  collection.registerVehicle("truck-1", "route-1", 10, 50);

  const cleanliness = new CleanlinessSystem(storage);
  cleanliness.registerDistrict("north", ["bin-north", "home-a"]);
  cleanliness.registerDistrict("south", ["shop-b", "bin-south"]);

  const utilities = new UtilityNetwork();
  utilities.setSupplyCapacity("electricity", 10);
  utilities.setSupplyCapacity("water", 10);
  utilities.registerBuilding("home-a", { electricity: 2, water: 1 });
  utilities.registerBuilding("shop-b", { electricity: 3, water: 2 });

  const disruption = new ServiceDisruptionSystem(collection, utilities);
  disruption.registerService("waste-collection", "waste-collection");
  disruption.registerService("city-power", "electricity");
  disruption.registerService("city-water", "water");

  return { storage, collection, cleanliness, utilities, disruption };
}

/** Every unit of garbage currently held across all registered containers. */
function totalStored(storage: WasteStorageSystem): number {
  let total = 0;
  for (const containerId of [
    ...storage.listBuildingStorageIds(),
    ...storage.listPublicBinIds(),
  ]) {
    const container =
      storage.storageOf(containerId) ?? storage.binOf(containerId);
    total += container?.total ?? 0;
  }
  return total;
}

describe("municipal service disruption (headless)", () => {
  it("disrupting services propagates observable consequences city-wide, and restoring recovers them", () => {
    const { storage, collection, cleanliness, utilities, disruption } = setup();

    // Baseline: the city runs. Activity-generated waste is collected
    // and delivered, the districts stay fully clean, and every building
    // operates on supplied utilities.
    storage.deposit("bin-north", 6);
    storage.deposit("home-a", 6);
    storage.deposit("shop-b", 4);
    storage.deposit("bin-south", 4);
    collection.advance(10); // the whole 40-unit route at speed 10.
    expect(totalStored(storage)).toBe(0);
    expect(collection.processingOf("plant-1")?.received).toBe(20);
    expect(collection.vehicleOf("truck-1")?.state).toBe("idle");
    expect(cleanliness.cityCleanliness()).toBe(100);
    utilities.advance(1);
    expect(utilities.buildingOf("home-a")?.operational).toBe(true);
    expect(utilities.buildingOf("shop-b")?.operational).toBe(true);
    expect(utilities.supplyOf("electricity")?.unmetDemand).toBe(0);
    expect(
      disruption.allServices().every((service) => !service.disrupted)
    ).toBe(true);

    // A truck goes mid-route with cargo aboard, then the waste service
    // and the power service are disabled.
    storage.deposit("bin-north", 6);
    storage.deposit("home-a", 6);
    collection.advance(1.5); // dispatched, collected 12, traveled to z=15.
    const frozen = collection.vehicleOf("truck-1");
    expect(frozen?.state).toBe("traveling");
    expect(frozen?.cargo).toBe(12);

    disruption.disrupt("waste-collection", 100);
    disruption.disrupt("city-power", 100);
    expect(collection.isSuspended()).toBe(true);
    expect(disruption.serviceOf("waste-collection")?.disrupted).toBe(true);
    expect(disruption.serviceOf("city-power")?.disrupted).toBe(true);
    // The untouched water service keeps running.
    expect(disruption.serviceOf("city-water")?.disrupted).toBe(false);
    const history = disruption.disruptionHistory();
    expect(history).toHaveLength(2);
    expect(history[0]?.startedAt).toBe(100);
    expect(history[0]?.endedAt).toBeNull();
    expect(history[1]?.endedAt).toBeNull();

    // Double-disrupting an active service does not restart it.
    disruption.disrupt("waste-collection", 120);
    expect(disruption.disruptionHistory()).toHaveLength(2);
    expect(disruption.disruptionHistory()[0]?.startedAt).toBe(100);

    // Consequences: activities keep producing waste while nothing is
    // collected, the districts grow dirtier, and the grid loses supply.
    for (let round = 0; round < 15; round++) {
      for (const containerId of CONTAINER_IDS) {
        storage.deposit(containerId, 2);
      }
      collection.advance(1); // suspended: the fleet collects nothing.
      cleanliness.advance(1);
      utilities.advance(1);
    }

    // The frozen truck kept its exact position, stop index, and cargo,
    // and the plant received nothing new.
    expect(collection.vehicleOf("truck-1")).toEqual(frozen);
    expect(collection.processingOf("plant-1")?.received).toBe(20);

    // Garbage piled up: every container holds what was deposited.
    expect(totalStored(storage)).toBe(120);
    expect(storage.storageOf("shop-b")?.total).toBe(30);

    // Both districts and the whole city grew measurably dirtier.
    const north = cleanliness.districtOf("north");
    const south = cleanliness.districtOf("south");
    expect(north?.wasteHeld).toBe(60);
    expect(south?.wasteHeld).toBe(60);
    expect(north?.cleanliness ?? 100).toBeLessThan(90);
    expect(south?.cleanliness ?? 100).toBeLessThan(90);
    expect(cleanliness.cityCleanliness()).toBeLessThan(90);

    // The outage left the buildings non-operational with visible unmet
    // demand; water kept flowing to the same buildings.
    expect(utilities.buildingOf("home-a")?.operational).toBe(false);
    expect(utilities.buildingOf("shop-b")?.operational).toBe(false);
    expect(utilities.buildingOf("home-a")?.electricityUnmet).toBe(30);
    expect(utilities.supplyOf("electricity")?.available).toBe(0);
    expect(utilities.supplyOf("electricity")?.unmetDemand).toBe(75);
    expect(utilities.supplyOf("electricity")?.availability).toBe(0);
    expect(utilities.supplyOf("water")?.availability).toBe(1);
    expect(utilities.supplyOf("water")?.unmetDemand).toBe(0);

    // Restoration: both services come back and the city recovers.
    disruption.restore("waste-collection", 200);
    disruption.restore("city-power", 200);
    expect(collection.isSuspended()).toBe(false);
    expect(disruption.serviceOf("waste-collection")?.disrupted).toBe(false);
    expect(disruption.serviceOf("city-power")?.disrupted).toBe(false);
    const closed = disruption.disruptionHistory();
    expect(closed).toHaveLength(2);
    expect(closed[0]?.endedAt).toBe(200);
    expect(closed[1]?.endedAt).toBe(200);

    // Restoring a service that is not disrupted is a no-op.
    disruption.restore("city-water", 210);
    expect(disruption.disruptionHistory()).toHaveLength(2);

    // Collection resumes: the frozen truck finishes its route and the
    // piled-up waste is cleared over the following dispatches.
    for (let pass = 0; pass < 8; pass++) {
      collection.advance(20);
    }
    expect(totalStored(storage)).toBe(0);
    expect(collection.processingOf("plant-1")?.received).toBe(152);
    const truck = collection.vehicleOf("truck-1");
    expect(truck?.state).toBe("idle");
    expect(truck?.cargo).toBe(0);

    // With the containers empty again, cleanliness recovers to fully
    // clean in every district and for the city.
    cleanliness.advance(300);
    expect(cleanliness.districtOf("north")?.cleanliness).toBe(100);
    expect(cleanliness.districtOf("south")?.cleanliness).toBe(100);
    expect(cleanliness.cityCleanliness()).toBe(100);

    // Supply resumes: demand is met again and the buildings operate.
    // Unmet demand is cumulative — it stays visible, never erased.
    utilities.advance(5);
    expect(utilities.buildingOf("home-a")?.operational).toBe(true);
    expect(utilities.buildingOf("shop-b")?.operational).toBe(true);
    expect(utilities.supplyOf("electricity")?.available).toBe(10);
    expect(utilities.supplyOf("electricity")?.availability).toBe(1);
    expect(utilities.supplyOf("electricity")?.unmetDemand).toBe(75);
  });

  it("keeps a kind's effect applied while any service of that kind is disrupted and lifts it only when the last one is restored", () => {
    const { collection, utilities, disruption } = setup();
    disruption.registerService("secondary-waste", "waste-collection");
    disruption.registerService("grid-backup", "electricity");

    disruption.disrupt("waste-collection", 10);
    disruption.disrupt("secondary-waste", 15);
    expect(collection.isSuspended()).toBe(true);

    // Restoring the first leaves the second still disrupted: the
    // suspension stays applied.
    disruption.restore("waste-collection", 20);
    expect(collection.isSuspended()).toBe(true);

    disruption.restore("secondary-waste", 25);
    expect(collection.isSuspended()).toBe(false);

    // The same lifetime rule holds for a utility kind shared by two
    // services.
    disruption.disrupt("city-power", 30);
    disruption.disrupt("grid-backup", 32);
    expect(utilities.supplyOf("electricity")?.available).toBe(0);

    disruption.restore("city-power", 40);
    expect(utilities.supplyOf("electricity")?.available).toBe(0);

    disruption.restore("grid-backup", 45);
    expect(utilities.supplyOf("electricity")?.available).toBe(10);
  });

  it("refuses invalid input and no-ops where there is nothing to disrupt or restore", () => {
    const { collection, disruption } = setup();

    // Empty ids and unknown kinds are refused without registering.
    disruption.registerService("", "waste-collection");
    disruption.registerService(
      "gas-service",
      "gas-heating" as unknown as ServiceKind
    );
    expect(disruption.serviceOf("")).toBeNull();
    expect(disruption.serviceOf("gas-service")).toBeNull();

    // Times must be simulated seconds: negative, NaN, and infinite are
    // refused without changing any state.
    disruption.disrupt("waste-collection", -1);
    disruption.disrupt("waste-collection", Number.NaN);
    disruption.disrupt("waste-collection", Number.POSITIVE_INFINITY);
    expect(disruption.serviceOf("waste-collection")?.disrupted).toBe(false);
    expect(collection.isSuspended()).toBe(false);
    expect(disruption.disruptionHistory()).toHaveLength(0);

    // Disrupting or restoring an unknown service changes nothing.
    disruption.disrupt("ghost-service", 5);
    disruption.restore("ghost-service", 6);
    expect(disruption.disruptionHistory()).toHaveLength(0);

    // Restoring a service that is not disrupted is a no-op.
    disruption.restore("waste-collection", 7);
    expect(collection.isSuspended()).toBe(false);
    expect(disruption.disruptionHistory()).toHaveLength(0);

    // A valid disruption still works afterwards, recorded with its kind.
    disruption.disrupt("waste-collection", 8);
    expect(collection.isSuspended()).toBe(true);
    const history = disruption.disruptionHistory();
    expect(history).toHaveLength(1);
    expect(history[0]?.serviceId).toBe("waste-collection");
    expect(history[0]?.kind).toBe("waste-collection");
  });

  it("hands out read-only snapshots that never change tracked state", () => {
    const { disruption } = setup();
    disruption.disrupt("city-power", 10);

    const snapshot = disruption.serviceOf("city-power");
    expect(snapshot?.disrupted).toBe(true);
    if (snapshot) {
      // Mutating the returned snapshot changes nothing tracked.
      Object.assign(snapshot, { disrupted: false });
    }
    expect(disruption.serviceOf("city-power")?.disrupted).toBe(true);

    const list = disruption.allServices() as ServiceState[];
    list.push({
      serviceId: "intruder",
      kind: "water",
      disrupted: true,
    });
    expect(disruption.allServices()).toHaveLength(3);
    expect(disruption.serviceOf("intruder")).toBeNull();
  });
});
