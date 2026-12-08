import { describe, it, expect } from "vitest";
import {
  UtilityNetwork,
  type BuildingUtilityState,
  type UtilitySupplyState,
} from "../../src/sim/municipal/utilities/index.js";

function buildingState(
  network: UtilityNetwork,
  buildingId: string
): BuildingUtilityState {
  const state = network.buildingOf(buildingId);
  if (!state) {
    throw new Error(`building ${buildingId} is not registered`);
  }
  return state;
}

function supplyState(
  network: UtilityNetwork,
  utilityId: "electricity" | "water"
): UtilitySupplyState {
  const state = network.supplyOf(utilityId);
  if (!state) {
    throw new Error(`supply of ${utilityId} is unknown`);
  }
  return state;
}

describe("municipal utilities (headless)", () => {
  it("buildings consume electricity and water as simulated time advances", () => {
    const network = new UtilityNetwork();
    network.setSupplyCapacity("electricity", 1000);
    network.setSupplyCapacity("water", 1000);
    network.registerBuilding("house-1", { electricity: 2, water: 1 });

    network.advance(1);
    let house = buildingState(network, "house-1");
    expect(house.electricityConsumed).toBe(2);
    expect(house.waterConsumed).toBe(1);
    expect(house.operational).toBe(true);

    // Fractional rates accrue: half a unit per second needs two seconds.
    network.registerBuilding("lamp", { electricity: 0.5, water: 0 });
    network.advance(1);
    expect(buildingState(network, "lamp").electricityConsumed).toBe(0);
    network.advance(1);
    expect(buildingState(network, "lamp").electricityConsumed).toBe(1);

    network.advance(3);
    house = buildingState(network, "house-1");
    expect(house.electricityConsumed).toBe(12); // 2 per second over 6 seconds.
    expect(house.waterConsumed).toBe(6);
    expect(buildingState(network, "lamp").electricityConsumed).toBe(2);

    const electricity = supplyState(network, "electricity");
    expect(electricity.totalConsumed).toBe(14);
    expect(electricity.unmetDemand).toBe(0);
    expect(electricity.availability).toBe(1);
  });

  it("demand exceeding supply drops availability and stops the building, and restocking resumes it", () => {
    const network = new UtilityNetwork();
    network.setSupplyCapacity("electricity", 3);
    network.setSupplyCapacity("water", 1000);
    network.registerBuilding("factory-1", { electricity: 4, water: 0 });

    // One advance demands 4 whole units but only 3 can be supplied: the
    // shortfall is visible and the building is non-operational.
    network.advance(1);
    const factory = buildingState(network, "factory-1");
    expect(factory.electricityConsumed).toBe(3);
    expect(factory.electricityUnmet).toBe(1);
    expect(factory.operational).toBe(false);

    const electricity = supplyState(network, "electricity");
    expect(electricity.availability).toBeCloseTo(0.75);
    expect(electricity.unmetDemand).toBe(1);

    // The shortfall persists visibly: the next advance demands one more
    // whole unit and the capacity still supplies only 3 of them.
    network.advance(1);
    const still = buildingState(network, "factory-1");
    expect(still.electricityConsumed).toBe(6);
    expect(still.electricityUnmet).toBe(2);
    expect(still.operational).toBe(false);

    // Raising capacity above demand makes the building operational again.
    network.setSupplyCapacity("electricity", 10);
    network.advance(1);
    const restored = buildingState(network, "factory-1");
    expect(restored.electricityConsumed).toBe(10);
    expect(restored.electricityUnmet).toBe(2); // past shortfall stays counted.
    expect(restored.operational).toBe(true);
  });

  it("an outage zeroes supply, its consequence is inspectable, and restore recovers", () => {
    const network = new UtilityNetwork();
    network.setSupplyCapacity("electricity", 100);
    network.setSupplyCapacity("water", 100);
    network.registerBuilding("shop-1", { electricity: 1, water: 1 });
    network.advance(2);
    expect(buildingState(network, "shop-1").operational).toBe(true);

    network.triggerOutage("electricity", 10);
    expect(supplyState(network, "electricity").available).toBe(0);

    // During the outage nothing is consumed and the building is down.
    network.advance(5);
    const shop = buildingState(network, "shop-1");
    expect(shop.electricityConsumed).toBe(2); // frozen at the pre-outage total.
    expect(shop.electricityUnmet).toBe(5);
    expect(shop.operational).toBe(false);

    const outage = network.outageHistory()[0];
    expect(outage.utilityId).toBe("electricity");
    expect(outage.startedAt).toBe(10);
    expect(outage.endedAt).toBe(null); // still in progress.

    // Restoring supply ends the outage and consumption resumes.
    network.restoreSupply("electricity", 20);
    network.advance(1);
    const recovered = buildingState(network, "shop-1");
    expect(recovered.electricityConsumed).toBe(3);
    expect(recovered.operational).toBe(true);

    const history = network.outageHistory();
    expect(history.length).toBe(1);
    expect(history[0].endedAt).toBe(20);
    expect(supplyState(network, "electricity").availability).toBe(1);
  });

  it("refuses invalid inputs without changing state", () => {
    const network = new UtilityNetwork();
    network.setSupplyCapacity("electricity", 50);
    network.setSupplyCapacity("water", 50);
    network.registerBuilding("house-1", { electricity: 1, water: 1 });
    network.advance(1);
    const before = buildingState(network, "house-1");
    const supplyBefore = supplyState(network, "electricity");

    // Bad capacity, rate, and duration inputs change nothing.
    network.setSupplyCapacity("electricity", -1);
    network.setSupplyCapacity("electricity", Number.NaN);
    network.registerBuilding("house-1", { electricity: -2, water: 1 });
    network.registerBuilding("", { electricity: 1, water: 1 });
    network.advance(-1);
    network.advance(Number.POSITIVE_INFINITY);

    expect(buildingState(network, "house-1")).toEqual(before);
    expect(supplyState(network, "electricity")).toEqual(supplyBefore);
    expect(network.buildingOf("house-1")?.operational).toBe(true);
    // The refused empty id was never registered.
    expect(network.buildingOf("")).toBe(null);
    expect(network.allBuildings().length).toBe(1);

    // Outage times must be valid too.
    network.triggerOutage("water", -5);
    expect(network.outageHistory().length).toBe(0);
    network.restoreSupply("water", 1);
    expect(network.outageHistory().length).toBe(0);
  });
});
