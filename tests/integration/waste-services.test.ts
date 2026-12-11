import { beforeEach, describe, expect, it } from "vitest";
import type { Position } from "../../src/core/types/index.js";
import { WasteGenerationSystem } from "../../src/sim/waste/generation/index.js";
import { WasteStorageSystem } from "../../src/sim/waste/storage/index.js";
import {
  WasteCollectionSystem,
  type CollectionRoute,
} from "../../src/sim/waste/collection/index.js";
import { WasteProcessingSystem } from "../../src/sim/waste/processing/index.js";
import { CleanlinessSystem } from "../../src/sim/environment/cleanliness/index.js";
import { UtilityNetwork } from "../../src/sim/municipal/utilities/index.js";
import { ServiceDisruptionSystem } from "../../src/sim/municipal/disruption/index.js";
import { resetPathCache } from "./fixtures.js";

/**
 * The interconnected services world: two activity sources deposit into a
 * public bin and a building storage, one truck collects the route down to
 * a processing plant that consumes the delivery, district cleanliness
 * reads the containers, and the municipal disruption registry holds the
 * waste-collection service plus the city power service over two wired
 * buildings.
 */
interface ServicesWorld {
  readonly generation: WasteGenerationSystem;
  readonly storage: WasteStorageSystem;
  readonly collection: WasteCollectionSystem;
  readonly processing: WasteProcessingSystem;
  readonly cleanliness: CleanlinessSystem;
  readonly utilities: UtilityNetwork;
  readonly disruption: ServiceDisruptionSystem;
}

function setupServices(): ServicesWorld {
  const generation = new WasteGenerationSystem();
  generation.registerContainer("bin-north", "public-bin", 40);
  generation.registerContainer("home-a", "building-storage", 60);
  generation.registerSource("citizen-1", "bin-north");
  generation.registerSource("shop-1", "home-a");

  const storage = new WasteStorageSystem();
  storage.registerPublicBin("bin-north", 40);
  storage.registerBuildingStorage("home-a", 60);

  const collection = new WasteCollectionSystem(storage);
  collection.registerProcessingFacility("plant-1", 100);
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
        targetId: "plant-1",
        position: { x: 0, y: 0, z: 20 } satisfies Position,
        role: "processing",
      },
    ],
  };
  collection.defineRoute(route);
  collection.registerVehicle("truck-1", "route-1", 10, 30);

  const processing = new WasteProcessingSystem(collection);
  processing.registerFacility("plant-1", 2);

  const cleanliness = new CleanlinessSystem(storage);
  cleanliness.registerDistrict("north", ["bin-north", "home-a"]);

  const utilities = new UtilityNetwork();
  utilities.setSupplyCapacity("electricity", 10);
  utilities.setSupplyCapacity("water", 10);
  utilities.registerBuilding("home-a", { electricity: 2, water: 1 });
  utilities.registerBuilding("shop-b", { electricity: 3, water: 2 });

  const disruption = new ServiceDisruptionSystem(collection, utilities);
  disruption.registerService("waste-service", "waste-collection");
  disruption.registerService("city-power", "electricity");

  return {
    generation,
    storage,
    collection,
    processing,
    cleanliness,
    utilities,
    disruption,
  };
}

/** Units currently held in one collection container, bin or building storage. */
function containerTotal(world: ServicesWorld, containerId: string): number {
  const container =
    world.storage.storageOf(containerId) ?? world.storage.binOf(containerId);
  return container?.total ?? 0;
}

/** Moves freshly generated units from the generation ledger into collection. */
function depositGenerated(
  world: ServicesWorld,
  containerId: string,
  units: number
): void {
  const deposited = world.storage.deposit(containerId, units);
  expect(deposited.accepted).toBe(units);
}

/** Every unit of garbage currently held across all registered containers. */
function totalStored(world: ServicesWorld): number {
  let total = 0;
  for (const containerId of [
    ...world.storage.listBuildingStorageIds(),
    ...world.storage.listPublicBinIds(),
  ]) {
    total += containerTotal(world, containerId);
  }
  return total;
}

/** Runs the fleet until the truck rests or the budget expires, in half-steps. */
function runFleet(world: ServicesWorld, maxSeconds: number): void {
  let elapsed = 0;
  while (elapsed < maxSeconds) {
    world.collection.advance(0.5);
    elapsed += 0.5;
    const truck = world.collection.vehicleOf("truck-1");
    if (truck !== null && truck.state === "idle" && elapsed >= 2) {
      // One extra idle tick confirms the loop finished rather than pausing.
      break;
    }
  }
}

beforeEach(() => {
  resetPathCache();
});

describe("waste chain: generation, storage, collection, processing", () => {
  it("waste generated by activities is collected, delivered, and processed", () => {
    const world = setupServices();

    // Activities generate waste into the generation ledger: every unit is
    // accounted for as stored, none refused.
    world.generation.recordActivity("citizen-1", "eat", 6);
    world.generation.recordActivity("shop-1", "restock", 4);
    expect(world.generation.generationOf("citizen-1")?.unitsStored).toBe(6);
    expect(world.generation.generationOf("shop-1")?.unitsStored).toBe(4);
    expect(world.generation.containerOf("bin-north")?.total).toBe(6);
    expect(world.generation.containerOf("home-a")?.total).toBe(4);
    // Nothing has been collected yet: the ledgers are separate until the
    // generated units move into the collection system's containers.
    expect(totalStored(world)).toBe(0);

    depositGenerated(world, "bin-north", 6);
    depositGenerated(world, "home-a", 4);
    expect(totalStored(world)).toBe(10);
    expect(world.cleanliness.cityCleanliness()).toBe(100);

    // The truck collects both containers and delivers to the plant.
    runFleet(world, 20);
    expect(containerTotal(world, "bin-north")).toBe(0);
    expect(containerTotal(world, "home-a")).toBe(0);
    expect(world.collection.processingOf("plant-1")?.received).toBe(10);
    expect(world.collection.vehicleOf("truck-1")?.cargo).toBe(0);

    // Processing drains the delivered buffer at its rate: stored falls
    // toward zero and processed accumulates what was withdrawn.
    const beforeDrain = world.processing.processingOf("plant-1");
    expect(beforeDrain?.stored).toBe(10);
    world.processing.advance(3); // 2 units/s × 3 s = 6 units consumed.
    const afterDrain = world.processing.processingOf("plant-1");
    expect(afterDrain?.stored).toBe(4);
    expect(afterDrain?.processed).toBe(6);
    expect(afterDrain?.received).toBe(10);

    // With the containers empty again, cleanliness stays fully clean.
    world.cleanliness.advance(2);
    expect(world.cleanliness.cityCleanliness()).toBe(100);
  });
});

describe("service disruptions propagate through the connected systems", () => {
  it("disrupting waste collection halts the fleet, garbage piles up, and cleanliness drops until restored", () => {
    const world = setupServices();

    // Baseline: generated waste is collected and the district stays clean.
    world.generation.recordActivity("citizen-1", "eat", 4);
    depositGenerated(world, "bin-north", 4);
    runFleet(world, 20);
    expect(totalStored(world)).toBe(0);
    const baselineReceived =
      world.collection.processingOf("plant-1")?.received ?? 0;
    expect(world.cleanliness.cityCleanliness()).toBe(100);

    // The municipal registry disrupts the waste-collection service: the
    // lever suspends the fleet the collection system runs on.
    expect(world.disruption.serviceOf("waste-service")?.disrupted).toBe(false);
    world.disruption.disrupt("waste-service", 10);
    expect(world.disruption.serviceOf("waste-service")?.disrupted).toBe(true);
    expect(world.collection.isSuspended()).toBe(true);

    // More waste is generated and moved into collection while the fleet is
    // suspended: nothing is collected, so it all piles up in the containers.
    world.generation.recordActivity("citizen-1", "eat", 6);
    world.generation.recordActivity("shop-1", "restock", 6);
    depositGenerated(world, "bin-north", 6);
    depositGenerated(world, "home-a", 6);
    expect(totalStored(world)).toBe(12);
    runFleet(world, 20);
    expect(world.collection.isSuspended()).toBe(true);
    expect(totalStored(world)).toBe(12);
    // No new delivery reaches processing while the fleet is suspended.
    expect(world.collection.processingOf("plant-1")?.received).toBe(
      baselineReceived
    );

    // The piled garbage propagates: the district holding the containers
    // loses cleanliness while the waste stands.
    world.cleanliness.advance(10);
    const dirty = world.cleanliness.districtOf("north");
    expect(dirty?.wasteHeld).toBe(12);
    expect(dirty?.cleanliness).toBeLessThan(100);

    // Restoring the service lifts the lever: the fleet resumes, collects
    // the backlog, and cleanliness recovers once the containers drain.
    world.disruption.restore("waste-service", 200);
    expect(world.disruption.serviceOf("waste-service")?.disrupted).toBe(false);
    expect(world.collection.isSuspended()).toBe(false);
    const history = world.disruption.disruptionHistory();
    expect(history).toHaveLength(1);
    expect(history[0].startedAt).toBe(10);
    expect(history[0].endedAt).toBe(200);

    runFleet(world, 20);
    expect(totalStored(world)).toBe(0);
    expect(
      world.collection.processingOf("plant-1")?.received ?? 0
    ).toBeGreaterThanOrEqual(baselineReceived + 12);

    world.cleanliness.advance(200);
    expect(world.cleanliness.districtOf("north")?.cleanliness).toBe(100);
  });

  it("a power outage zeroes supply and buildings go non-operational until the service is restored", () => {
    const world = setupServices();
    world.utilities.advance(1);
    expect(world.utilities.buildingOf("home-a")?.operational).toBe(true);
    expect(world.utilities.supplyOf("electricity")?.unmetDemand).toBe(0);

    // Disrupting the power service pulls the utility network's outage
    // lever: supply drops to zero and every registered building fails.
    world.disruption.disrupt("city-power", 0);
    world.utilities.advance(1);
    expect(world.utilities.supplyOf("electricity")?.available).toBe(0);
    expect(
      world.utilities.supplyOf("electricity")?.unmetDemand
    ).toBeGreaterThan(0);
    expect(world.utilities.buildingOf("home-a")?.operational).toBe(false);
    expect(world.utilities.buildingOf("shop-b")?.operational).toBe(false);

    // Restoring brings the supply back and the buildings operate again:
    // available supply returns to capacity and no further demand goes unmet.
    world.disruption.restore("city-power", 5);
    world.utilities.advance(1);
    const supply = world.utilities.supplyOf("electricity");
    expect(supply?.available).toBe(supply?.capacity);
    const unmetAfterRestore = supply?.unmetDemand;
    world.utilities.advance(1);
    expect(world.utilities.supplyOf("electricity")?.unmetDemand).toBe(
      unmetAfterRestore
    );
    expect(world.utilities.buildingOf("home-a")?.operational).toBe(true);
    expect(world.utilities.buildingOf("shop-b")?.operational).toBe(true);
  });
});
