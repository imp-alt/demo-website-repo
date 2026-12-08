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
import {
  BusinessLedger,
  executePurchase,
} from "../../src/sim/economy/purchase/index.js";

const DT = 0.1;

/** Builds a citizen entity directly, so the test controls every field. */
function makeCitizen(
  id: string,
  homeBuildingId: string | null,
  position: Position,
  amountCents = 0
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
    money: { amount: amountCents, currency: "USD" },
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

describe("retail purchase transaction (headless)", () => {
  it("moves one price from the citizen to the business and one shelf unit", () => {
    const citizen = makeCitizen("citizen-1", null, { x: 0, y: 0, z: 0 }, 1000);
    const businesses = new BusinessLedger();
    const stock = new GroceryStock();
    stock.seed("grocery-1", ["bread"], 2);

    const outcome = executePurchase(
      citizen,
      { businessId: "grocery-1", item: "bread", priceCents: 250 },
      { businesses, stock }
    );

    expect(outcome).toEqual({ ok: true, priceCents: 250 });
    expect(citizen.money).toEqual({ amount: 750, currency: "USD" });
    expect(Number.isInteger(citizen.money.amount)).toBe(true);
    expect(businesses.balanceOf("grocery-1")).toBe(250);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(1);
    // Money is conserved: every cent debited from the citizen was credited
    // to the business, in the same integer cents.
    expect(citizen.money.amount + businesses.balanceOf("grocery-1")).toBe(1000);
    // An unknown business starts at zero.
    expect(businesses.balanceOf("grocery-unknown")).toBe(0);
  });

  it("refuses a purchase the citizen cannot afford and changes nothing", () => {
    const citizen = makeCitizen("citizen-1", null, { x: 0, y: 0, z: 0 }, 100);
    const businesses = new BusinessLedger();
    const stock = new GroceryStock();
    stock.seed("grocery-1", ["bread"], 2);

    const outcome = executePurchase(
      citizen,
      { businessId: "grocery-1", item: "bread", priceCents: 250 },
      { businesses, stock }
    );

    expect(outcome).toEqual({ ok: false, reason: "insufficient-funds" });
    expect(citizen.money.amount).toBe(100);
    expect(businesses.balanceOf("grocery-1")).toBe(0);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(2);
  });

  it("refuses a purchase against an empty shelf and moves no money", () => {
    const citizen = makeCitizen("citizen-1", null, { x: 0, y: 0, z: 0 }, 1000);
    const businesses = new BusinessLedger();
    const stock = new GroceryStock();
    stock.seed("grocery-1", ["bread"], 1);
    const ledgers = { businesses, stock };

    const first = executePurchase(
      citizen,
      { businessId: "grocery-1", item: "bread", priceCents: 250 },
      ledgers
    );
    expect(first).toEqual({ ok: true, priceCents: 250 });

    // The shelf is now empty: the second purchase is refused without
    // touching money, ledger, or shelf.
    const second = executePurchase(
      citizen,
      { businessId: "grocery-1", item: "bread", priceCents: 250 },
      ledgers
    );
    expect(second).toEqual({ ok: false, reason: "out-of-stock" });
    expect(citizen.money.amount).toBe(750);
    expect(businesses.balanceOf("grocery-1")).toBe(250);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(0);
    expect(stock.hasStock("grocery-1")).toBe(false);
  });

  it("refuses an invalid price and changes nothing", () => {
    const citizen = makeCitizen("citizen-1", null, { x: 0, y: 0, z: 0 }, 1000);
    const businesses = new BusinessLedger();
    const stock = new GroceryStock();
    stock.seed("grocery-1", ["bread"], 2);

    const negative = executePurchase(
      citizen,
      { businessId: "grocery-1", item: "bread", priceCents: -250 },
      { businesses, stock }
    );
    const fractional = executePurchase(
      citizen,
      { businessId: "grocery-1", item: "bread", priceCents: 10.5 },
      { businesses, stock }
    );

    expect(negative).toEqual({ ok: false, reason: "invalid-price" });
    expect(fractional).toEqual({ ok: false, reason: "invalid-price" });
    expect(citizen.money.amount).toBe(1000);
    expect(businesses.balanceOf("grocery-1")).toBe(0);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(2);
  });

  it("never drives money or stock negative across repeated buys", () => {
    const citizen = makeCitizen("citizen-1", null, { x: 0, y: 0, z: 0 }, 500);
    const businesses = new BusinessLedger();
    const stock = new GroceryStock();
    stock.seed("grocery-1", ["bread"], 3);
    const ledgers = { businesses, stock };
    const request = {
      businessId: "grocery-1",
      item: "bread",
      priceCents: 250,
    };

    expect(executePurchase(citizen, request, ledgers)).toEqual({
      ok: true,
      priceCents: 250,
    });
    expect(executePurchase(citizen, request, ledgers)).toEqual({
      ok: true,
      priceCents: 250,
    });
    // The funds are spent: every further buy is refused without touching
    // anything, and the balance never goes negative.
    expect(executePurchase(citizen, request, ledgers)).toEqual({
      ok: false,
      reason: "insufficient-funds",
    });
    expect(executePurchase(citizen, request, ledgers)).toEqual({
      ok: false,
      reason: "insufficient-funds",
    });

    expect(citizen.money.amount).toBe(0);
    expect(citizen.money.amount).toBeGreaterThanOrEqual(0);
    expect(businesses.balanceOf("grocery-1")).toBe(500);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(1);
  });
});

describe("shopping trip with purchase deps (headless)", () => {
  it("moves exactly one price and one shelf unit per trip, once", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const stock = new GroceryStock();
    const pantry = new GroceryPantry();
    const businesses = new BusinessLedger();
    stock.seed("grocery-1", ["bread", "milk"], 2);
    const home = world.buildings[0];
    const grocery = makeGrocery(world, "grocery-1", 2);
    const citizen = makeCitizen(
      "citizen-1",
      home.id,
      { ...home.entryPoint },
      1000
    );

    const activity = shopActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      candidates: [grocery],
      destinationId: grocery.id,
      stock,
      pantry,
      shoppingDurationSeconds: 1,
      purchase: { businesses, prices: { bread: 250, milk: 150 } },
    });

    const arriveTime = driveUntil(activity, "shopping", 60);
    expect(activity.currentPhase).toBe("shopping");
    // Exactly one transaction on arrival: bread is the first stocked item.
    expect(citizen.money.amount).toBe(750);
    expect(businesses.balanceOf("grocery-1")).toBe(250);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(1);
    expect(stock.unitsOf("grocery-1", "milk")).toBe(2);
    expect(pantry.itemCount("citizen-1", "bread")).toBe(1);
    expect(pantry.itemCount("citizen-1", "milk")).toBe(0);

    // Many more shopping-phase ticks: the transaction is not repeated.
    for (let t = arriveTime + DT; t < arriveTime + 1; t += DT) {
      activity.update(DT, t);
    }
    expect(citizen.money.amount).toBe(750);
    expect(businesses.balanceOf("grocery-1")).toBe(250);
    expect(stock.totalUnits("grocery-1")).toBe(3);
    expect(pantry.itemCount("citizen-1", "bread")).toBe(1);

    driveUntil(activity, "done", 10, arriveTime);
    expect(activity.currentPhase).toBe("done");
    // Money and stock moved together, exactly once, and totals are
    // conserved across the whole trip.
    expect(citizen.money.amount + businesses.balanceOf("grocery-1")).toBe(1000);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(1);
    expect(stock.unitsOf("grocery-1", "milk")).toBe(2);
  });

  it("leaves money, shelf, and pantry untouched when the item has no price", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const stock = new GroceryStock();
    const pantry = new GroceryPantry();
    const businesses = new BusinessLedger();
    stock.seed("grocery-1", ["bread"], 2);
    const home = world.buildings[0];
    const grocery = makeGrocery(world, "grocery-1", 2);
    const citizen = makeCitizen(
      "citizen-1",
      home.id,
      { ...home.entryPoint },
      1000
    );

    const activity = shopActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      candidates: [grocery],
      destinationId: grocery.id,
      stock,
      pantry,
      shoppingDurationSeconds: 1,
      // Bread carries no price: stock would move without money, so the
      // buy is refused.
      purchase: { businesses, prices: { milk: 150 } },
    });

    driveUntil(activity, "done", 70);
    expect(activity.currentPhase).toBe("done");
    expect(citizen.money.amount).toBe(1000);
    expect(businesses.balanceOf("grocery-1")).toBe(0);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(2);
    expect(pantry.itemCount("citizen-1", "bread")).toBe(0);
  });

  it("lets a shopper who cannot afford the first item shop on without it", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const stock = new GroceryStock();
    const pantry = new GroceryPantry();
    const businesses = new BusinessLedger();
    stock.seed("grocery-1", ["bread"], 2);
    const home = world.buildings[0];
    const grocery = makeGrocery(world, "grocery-1", 2);
    const citizen = makeCitizen(
      "citizen-1",
      home.id,
      { ...home.entryPoint },
      100
    );

    const activity = shopActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      candidates: [grocery],
      destinationId: grocery.id,
      stock,
      pantry,
      shoppingDurationSeconds: 1,
      purchase: { businesses, prices: { bread: 250, milk: 150 } },
    });

    driveUntil(activity, "done", 70);
    expect(activity.currentPhase).toBe("done");
    // The refused purchase fabricated nothing: no money moved, no stock
    // left the shelf, and the pantry stayed empty — but the trip itself
    // completed normally with an entry and an exit record.
    expect(citizen.money.amount).toBe(100);
    expect(businesses.balanceOf("grocery-1")).toBe(0);
    expect(stock.unitsOf("grocery-1", "bread")).toBe(2);
    expect(pantry.itemCount("citizen-1", "bread")).toBe(0);
    const records = tracker.getHistory();
    expect(records).toHaveLength(1);
    expect(records[0].buildingId).toBe("grocery-1");
    expect(records[0].exitTime).not.toBeNull();
  });
});
