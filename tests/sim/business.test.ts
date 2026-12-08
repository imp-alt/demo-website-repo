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
} from "../../src/sim/activities/shop/index.js";
import {
  BusinessFinances,
  type BusinessFinancesState,
} from "../../src/sim/economy/business/index.js";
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

describe("business finances (headless)", () => {
  it("accumulates revenue through real purchase transactions", () => {
    const citizen = makeCitizen("citizen-1", null, { x: 0, y: 0, z: 0 }, 1000);
    const businesses = new BusinessLedger();
    const stock = new GroceryStock();
    const finances = new BusinessFinances();
    stock.seed("grocery-1", ["bread"], 2);

    const first = executePurchase(
      citizen,
      { businessId: "grocery-1", item: "bread", priceCents: 250 },
      { businesses, stock, finances }
    );
    const second = executePurchase(
      citizen,
      { businessId: "grocery-1", item: "bread", priceCents: 250 },
      { businesses, stock, finances }
    );
    expect(first).toEqual({ ok: true, priceCents: 250 });
    expect(second).toEqual({ ok: true, priceCents: 250 });

    const state = finances.financesOf("grocery-1");
    expect(state).not.toBeNull();
    expect(state?.revenueCents).toBe(500);
    expect(state?.operatingCostCents).toBe(0);
    expect(state?.profitCents).toBe(500);
    expect(state?.unprofitable).toBe(false);

    // The shelf is empty now: a refused purchase records no revenue,
    // so the accumulated state is exactly what the sales paid in.
    const refused = executePurchase(
      citizen,
      { businessId: "grocery-1", item: "bread", priceCents: 250 },
      { businesses, stock, finances }
    );
    expect(refused).toEqual({ ok: false, reason: "out-of-stock" });
    expect(finances.financesOf("grocery-1")?.revenueCents).toBe(500);
  });

  it("records revenue as the store earns it during a shopping trip", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const stock = new GroceryStock();
    const pantry = new GroceryPantry();
    const businesses = new BusinessLedger();
    const finances = new BusinessFinances();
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
      purchase: {
        businesses,
        prices: { bread: 250 },
        finances,
      },
    });

    let time = 0;
    while (time < 60 && activity.currentPhase !== "done") {
      activity.update(DT, time);
      time += DT;
    }

    // The trip's one purchase landed in the store's revenue: the same
    // integer cents the citizen paid and the ledger received.
    expect(businesses.balanceOf("grocery-1")).toBe(250);
    expect(finances.financesOf("grocery-1")?.revenueCents).toBe(250);
    expect(citizen.money.amount + businesses.balanceOf("grocery-1")).toBe(1000);
  });

  it("accrues operating costs over elapsed simulated time", () => {
    const finances = new BusinessFinances();
    finances.setOperatingCostRate("grocery-1", 10);

    // Ten simulated seconds at 10 cents per second: 100 cents of costs.
    for (let t = 0; t < 10; t += 1) {
      finances.accrueOperatingCosts(1);
    }

    const state = finances.financesOf("grocery-1");
    expect(state?.operatingCostCents).toBe(100);
    expect(Number.isInteger(state?.operatingCostCents)).toBe(true);
    // With no sales yet, costs alone put the business at a loss.
    expect(state?.revenueCents).toBe(0);
    expect(state?.profitCents).toBe(-100);
    expect(state?.unprofitable).toBe(true);

    // Costs keep accruing on top of what already landed.
    finances.accrueOperatingCosts(5);
    expect(finances.financesOf("grocery-1")?.operatingCostCents).toBe(150);
  });

  it("keeps every stored amount an integer cent under fractional accrual", () => {
    const finances = new BusinessFinances();
    finances.setOperatingCostRate("grocery-1", 10);

    // 0.25 s at 10 cents/s is 2.5 cents: only whole cents are charged and
    // the remainder carries into later accruals, so nothing is lost.
    for (let i = 0; i < 4; i += 1) {
      finances.accrueOperatingCosts(0.25);
    }
    const state = finances.financesOf("grocery-1");
    expect(state?.operatingCostCents).toBe(10);
    expect(Number.isInteger(state?.operatingCostCents)).toBe(true);
  });

  it("shows a business recovering once its revenue covers its costs", () => {
    const finances = new BusinessFinances();
    finances.setOperatingCostRate("grocery-1", 5);
    for (let t = 0; t < 10; t += 1) {
      finances.accrueOperatingCosts(1);
    }
    // 50 cents of costs, no sales: failing.
    expect(finances.financesOf("grocery-1")?.unprofitable).toBe(true);

    // A sale that covers the loss flips the financial state back.
    finances.recordRevenue("grocery-1", 600);
    const state = finances.financesOf("grocery-1") as BusinessFinancesState;
    expect(state.revenueCents).toBe(600);
    expect(state.operatingCostCents).toBe(50);
    expect(state.profitCents).toBe(550);
    expect(state.unprofitable).toBe(false);
  });

  it("reads unknown businesses as null and lists known ones", () => {
    const finances = new BusinessFinances();
    finances.setOperatingCostRate("grocery-1", 10);
    finances.recordRevenue("cafe-2", 250);

    expect(finances.financesOf("grocery-unknown")).toBeNull();
    // A business with only a cost rate has zero revenue and zero costs.
    expect(finances.financesOf("grocery-1")).toEqual({
      revenueCents: 0,
      operatingCostCents: 0,
      profitCents: 0,
      unprofitable: false,
    });
    expect(finances.listBusinessIds().sort()).toEqual(["cafe-2", "grocery-1"]);
  });

  it("refuses invalid amounts and durations without changing state", () => {
    const finances = new BusinessFinances();

    // Invalid revenue leaves no financial history behind.
    finances.recordRevenue("grocery-1", -100);
    finances.recordRevenue("grocery-1", 10.5);
    expect(finances.financesOf("grocery-1")).toBeNull();

    // An invalid rate is refused, so accrual charges nothing.
    finances.setOperatingCostRate("grocery-1", -10);
    finances.setOperatingCostRate("grocery-1", 2.5);
    expect(finances.financesOf("grocery-1")).toBeNull();
    finances.setOperatingCostRate("grocery-1", 10);
    finances.accrueOperatingCosts(-5);
    finances.accrueOperatingCosts(Number.NaN);
    expect(finances.financesOf("grocery-1")?.operatingCostCents).toBe(0);

    // A valid duration still accrues after the refusals.
    finances.accrueOperatingCosts(2);
    expect(finances.financesOf("grocery-1")?.operatingCostCents).toBe(20);
  });
});
