import { describe, it, expect } from "vitest";
import type {
  Building,
  Citizen,
  Position,
} from "../../src/core/types/index.js";
import { createWorld } from "../../src/sim/world.js";
import { OccupancyTracker } from "../../src/sim/occupancy.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import {
  shopActivity,
  GroceryPantry,
  GroceryStock,
  type ShopPhase,
} from "../../src/sim/activities/shop/index.js";

const DT = 0.1;

/** Builds a citizen entity directly, so the test controls every field. */
function makeCitizen(
  id: string,
  homeBuildingId: string | null,
  position: Position
): Citizen {
  return {
    id,
    name: "Test Citizen",
    position,
    needs: {
      hunger: 0,
      thirst: 0,
      energy: 0,
      hygiene: 0,
      comfort: 0,
      social: 0,
      leisure: 0,
    },
    money: { amount: 0, currency: "USD" },
    currentActivity: null,
    homeBuildingId,
    workBuildingId: null,
  };
}

/**
 * A grocery store at building B's location (so the reference-slice nav
 * graph reaches it) with a customer capacity: createBuilding leaves
 * capacity at 0, and a store with no capacity can never serve anyone.
 */
function makeGrocery(
  world: ReturnType<typeof createWorld>,
  id: string,
  capacity: number
): Building {
  const b = world.buildings[1];
  return {
    id,
    type: "commercial",
    position: { ...b.position },
    entryPoint: { ...b.entryPoint },
    exitPoint: { ...b.exitPoint },
    capacity,
    occupants: [],
  };
}

/** Drives the activity until it reaches the given phase or the budget ends. */
function driveUntil(
  activity: { update(dt: number, time: number): void; currentPhase: ShopPhase },
  phase: ShopPhase,
  maxSeconds: number,
  startTime = 0
): number {
  let time = startTime;
  while (time < startTime + maxSeconds) {
    activity.update(DT, time);
    if (activity.currentPhase === phase) {
      return time;
    }
    time += DT;
  }
  return time;
}

describe("shop activity (headless)", () => {
  it("a purchase decrements the store shelf and fills the citizen pantry", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const stock = new GroceryStock();
    const pantry = new GroceryPantry();
    stock.seed("grocery-1", ["bread", "milk"], 2);
    const home = world.buildings[0];
    const grocery = makeGrocery(world, "grocery-1", 2);
    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });

    const activity = shopActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      candidates: [grocery],
      destinationId: grocery.id,
      stock,
      pantry,
      shoppingDurationSeconds: 1,
    });

    expect(activity.currentPhase).toBe("walking-to-store");
    expect(activity.currentStore?.id).toBe("grocery-1");

    const arriveTime = driveUntil(activity, "shopping", 60);
    expect(activity.currentPhase).toBe("shopping");
    // The first stocked item was bought: the shelf dropped by one unit and
    // the pantry gained it.
    expect(stock.unitsOf("grocery-1", "bread")).toBe(1);
    expect(stock.unitsOf("grocery-1", "milk")).toBe(2);
    expect(pantry.itemCount("citizen-1", "bread")).toBe(1);
    expect(pantry.itemCount("citizen-1", "milk")).toBe(0);
    expect(tracker.isOccupied(citizen.id)).toBe(true);
    // No purchase deps were supplied, so the buy moved goods only and
    // the citizen's money is untouched.
    expect(citizen.money.amount).toBe(0);

    driveUntil(activity, "done", 10, arriveTime);
    expect(activity.currentPhase).toBe("done");
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    const record = tracker.getHistory()[0];
    expect(record.buildingId).toBe("grocery-1");
    expect(record.exitTime).not.toBeNull();
    expect(citizen.position).toEqual(grocery.exitPoint);
  });

  it("an out-of-stock store sends the citizen to an alternative with stock", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const stock = new GroceryStock();
    const pantry = new GroceryPantry();
    stock.seed("grocery-1", ["bread"], 1);
    stock.seed("grocery-2", ["milk"], 3);
    const home = world.buildings[0];
    const first = makeGrocery(world, "grocery-1", 2);
    const second = makeGrocery(world, "grocery-2", 2);
    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });

    const activity = shopActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      candidates: [first, second],
      destinationId: first.id,
      stock,
      pantry,
      shoppingDurationSeconds: 1,
    });
    expect(activity.currentStore?.id).toBe("grocery-1");

    // The directed store drains before the citizen arrives (another
    // shopper got there first): the shelves are empty by arrival time.
    expect(stock.buy("grocery-1", "bread")).toBe(true);
    expect(stock.hasStock("grocery-1")).toBe(false);

    const arriveTime = driveUntil(activity, "shopping", 60);
    expect(activity.currentPhase).toBe("shopping");
    // The citizen re-targeted the stocked alternative instead of giving up.
    expect(activity.currentStore?.id).toBe("grocery-2");
    expect(stock.unitsOf("grocery-2", "milk")).toBe(2);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(0);
    expect(pantry.itemCount("citizen-1", "milk")).toBe(1);

    // Only the alternative store was ever entered.
    const entered = tracker.getHistory().map((record) => record.buildingId);
    expect(entered).toEqual(["grocery-2"]);
    expect(tracker.getHistory()[0].exitTime).toBeNull();
    driveUntil(activity, "done", 10, arriveTime);
    expect(tracker.getHistory()[0].exitTime).not.toBeNull();
  });

  it("a store that fills up mid-walk redirects the citizen to another store", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const stock = new GroceryStock();
    const pantry = new GroceryPantry();
    stock.seed("grocery-1", ["bread"], 5);
    stock.seed("grocery-2", ["milk"], 5);
    const home = world.buildings[0];
    const first = makeGrocery(world, "grocery-1", 2);
    const second = makeGrocery(world, "grocery-2", 2);
    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });

    const activity = shopActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      candidates: [first, second],
      destinationId: first.id,
      stock,
      pantry,
      shoppingDurationSeconds: 1,
    });
    expect(activity.currentStore?.id).toBe("grocery-1");

    // One shopper inside; the store reaches capacity while this citizen
    // is still walking.
    const other = makeCitizen("shopper-x", null, { ...first.entryPoint });
    tracker.enterBuilding(other, first, 0);
    tracker.enterBuilding(
      makeCitizen("shopper-y", null, { ...first.entryPoint }),
      first,
      0
    );
    expect(tracker.occupancyCount(first)).toBe(2);

    driveUntil(activity, "shopping", 60);
    expect(activity.currentPhase).toBe("shopping");
    // The full store was skipped on arrival; the citizen shopped elsewhere.
    expect(activity.currentStore?.id).toBe("grocery-2");
    const thisCitizen = tracker
      .getHistory()
      .filter((record) => record.citizenId === "citizen-1");
    expect(thisCitizen.map((r) => r.buildingId)).toEqual(["grocery-2"]);
    expect(pantry.itemCount("citizen-1", "milk")).toBe(1);
    // The full store's shelves were never touched.
    expect(stock.unitsOf("grocery-1", "bread")).toBe(5);
  });

  it("with no store that can serve, the activity stays inert", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const stock = new GroceryStock();
    const pantry = new GroceryPantry();
    const home = world.buildings[0];
    const grocery = makeGrocery(world, "grocery-1", 2);
    const startPos = { ...home.entryPoint };
    const citizen = makeCitizen("citizen-1", home.id, { ...startPos });

    // The only candidate has empty shelves.
    const activity = shopActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      candidates: [grocery],
      destinationId: grocery.id,
      stock,
      pantry,
      shoppingDurationSeconds: 1,
    });

    expect(activity.currentPhase).toBe("done");
    expect(activity.currentStore).toBeNull();

    let time = 0;
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.position).toEqual(startPos);
    expect(tracker.getHistory()).toHaveLength(0);
    expect(pantry.itemCount("citizen-1", "bread")).toBe(0);
  });

  it("a store that drains mid-walk with no alternative ends inert on arrival", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const stock = new GroceryStock();
    const pantry = new GroceryPantry();
    stock.seed("grocery-1", ["bread"], 1);
    const home = world.buildings[0];
    const grocery = makeGrocery(world, "grocery-1", 2);
    const startPos = { ...home.entryPoint };
    const citizen = makeCitizen("citizen-1", home.id, { ...startPos });

    const activity = shopActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      candidates: [grocery],
      destinationId: grocery.id,
      stock,
      pantry,
      shoppingDurationSeconds: 1,
    });
    expect(activity.currentStore?.id).toBe("grocery-1");

    // Drain the last unit while the citizen walks.
    expect(stock.buy("grocery-1", "bread")).toBe(true);

    driveUntil(activity, "done", 60);
    expect(activity.currentPhase).toBe("done");
    // No entry record: the citizen never got to shop.
    expect(tracker.getHistory()).toHaveLength(0);
    expect(pantry.itemCount("citizen-1", "bread")).toBe(0);
  });

  it("store stock never goes negative on repeated buys", () => {
    const stock = new GroceryStock();
    stock.seed("grocery-1", ["bread"], 1);

    expect(stock.buy("grocery-1", "bread")).toBe(true);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(0);
    // Further buys are refused without touching the shelf.
    expect(stock.buy("grocery-1", "bread")).toBe(false);
    expect(stock.buy("grocery-1", "bread")).toBe(false);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(0);
    expect(stock.totalUnits("grocery-1")).toBe(0);
    expect(stock.hasStock("grocery-1")).toBe(false);
    expect(stock.stockedItems("grocery-1")).toEqual([]);
  });
});
