import { describe, it, expect } from "vitest";
import type { Citizen, Position } from "../../src/core/types/index.js";
import {
  BusinessLedger,
  executePurchase,
  type PurchaseStock,
} from "../../src/sim/economy/purchase/index.js";
import { payIncome } from "../../src/sim/economy/finance/index.js";
import {
  DEFAULT_MAX_ECONOMIC_EVENTS,
  EconomicEventRecorder,
  type EconomicEvent,
} from "../../src/sim/events/economic/index.js";

/** Builds a citizen entity directly, so the test controls every field. */
function makeCitizen(id: string, amountCents = 0): Citizen {
  const position: Position = { x: 0, y: 0, z: 0 };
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
    homeBuildingId: null,
    workBuildingId: null,
  };
}

/** A shelf holding one unit of every requested item, until bought out. */
function makeStock(): PurchaseStock {
  const stocked = new Set<string>(["bread"]);
  return {
    buy(_businessId: string, item: string): boolean {
      if (!stocked.has(item)) {
        return false;
      }
      stocked.delete(item);
      return true;
    },
  };
}

describe("EconomicEventRecorder", () => {
  it("stores a purchase record and reads it back with its cause context", () => {
    const recorder = new EconomicEventRecorder();

    const stored = recorder.recordPurchase({
      citizenId: "citizen-1",
      businessId: "grocery-a",
      item: "bread",
      priceCents: 350,
    });

    expect(stored).toEqual({
      type: "purchase-completed",
      citizenId: "citizen-1",
      businessId: "grocery-a",
      item: "bread",
      priceCents: 350,
    });
    expect(recorder.count()).toBe(1);
    expect(recorder.recent()).toEqual([stored]);
  });

  it("stores an income record and reads it back with its cause context", () => {
    const recorder = new EconomicEventRecorder();

    const stored = recorder.recordIncome({
      citizenId: "citizen-2",
      employer: "factory-b",
      amountCents: 12000,
    });

    expect(stored).toEqual({
      type: "income-paid",
      citizenId: "citizen-2",
      employer: "factory-b",
      amountCents: 12000,
    });
    expect(recorder.ofCitizen("citizen-2")).toEqual([stored]);
  });

  it("reads records newest first and honours a read limit", () => {
    const recorder = new EconomicEventRecorder();
    for (let i = 1; i <= 5; i++) {
      recorder.recordIncome({
        citizenId: "citizen-1",
        employer: "factory-b",
        amountCents: i,
      });
    }

    expect(recorder.recent().map((e) => e.amountCents)).toEqual([
      5, 4, 3, 2, 1,
    ]);
    expect(recorder.recent(2).map((e) => e.amountCents)).toEqual([5, 4]);
    expect(recorder.recent(99)).toHaveLength(5);
    expect(recorder.recent(0)).toEqual([]);
  });

  it("keeps each citizen's transactions separate on inspection", () => {
    const recorder = new EconomicEventRecorder();
    recorder.recordPurchase({
      citizenId: "citizen-1",
      businessId: "grocery-a",
      item: "bread",
      priceCents: 100,
    });
    recorder.recordIncome({
      citizenId: "citizen-2",
      employer: "factory-b",
      amountCents: 200,
    });

    expect(recorder.ofCitizen("citizen-1").map((e) => e.type)).toEqual([
      "purchase-completed",
    ]);
    expect(recorder.ofCitizen("citizen-2").map((e) => e.type)).toEqual([
      "income-paid",
    ]);
    expect(recorder.ofCitizen("citizen-3")).toEqual([]);
  });

  it("hands back detached arrays that cannot mutate the log", () => {
    const recorder = new EconomicEventRecorder();
    recorder.recordIncome({
      citizenId: "citizen-1",
      employer: "factory-b",
      amountCents: 100,
    });

    // Mutating the returned array must not affect the recorded log.
    const recent = recorder.recent() as EconomicEvent[];
    recent.length = 0;
    expect(recorder.count()).toBe(1);
    expect(recorder.recent()).toHaveLength(1);
  });

  it("bounds memory: recording beyond the cap evicts the oldest records", () => {
    const recorder = new EconomicEventRecorder(3);
    for (let i = 1; i <= 10; i++) {
      recorder.recordIncome({
        citizenId: "citizen-1",
        employer: "factory-b",
        amountCents: i,
      });
    }

    expect(recorder.count()).toBe(3);
    // The three newest records survive; the seven oldest are evicted.
    expect(recorder.recent().map((e) => e.amountCents)).toEqual([10, 9, 8]);
  });

  it("defaults to a sane cap that still bounds memory", () => {
    const recorder = new EconomicEventRecorder();
    const total = DEFAULT_MAX_ECONOMIC_EVENTS + 20;
    for (let i = 1; i <= total; i++) {
      recorder.recordPurchase({
        citizenId: `citizen-${i}`,
        businessId: "grocery-a",
        item: "bread",
        priceCents: 1,
      });
    }

    expect(recorder.count()).toBe(DEFAULT_MAX_ECONOMIC_EVENTS);
    expect(recorder.recent(1)[0].priceCents).toBe(1);
    expect(recorder.recent(1)[0]).toMatchObject({
      citizenId: `citizen-${total}`,
    });
  });

  it("refuses a non-positive or non-integer cap", () => {
    expect(() => new EconomicEventRecorder(0)).toThrow(RangeError);
    expect(() => new EconomicEventRecorder(-1)).toThrow(RangeError);
    expect(() => new EconomicEventRecorder(2.5)).toThrow(RangeError);
  });
});

describe("economic events on the transaction paths (headless)", () => {
  it("records a purchase-completed event when a purchase succeeds", () => {
    const citizen = makeCitizen("citizen-1", 1000);
    const recorder = new EconomicEventRecorder();
    const ledgers = {
      businesses: new BusinessLedger(),
      stock: makeStock(),
      events: recorder,
    };

    const outcome = executePurchase(
      citizen,
      { businessId: "grocery-a", item: "bread", priceCents: 350 },
      ledgers
    );

    expect(outcome).toEqual({ ok: true, priceCents: 350 });
    expect(recorder.count()).toBe(1);
    expect(recorder.recent()[0]).toEqual({
      type: "purchase-completed",
      citizenId: "citizen-1",
      businessId: "grocery-a",
      item: "bread",
      priceCents: 350,
    });
  });

  it("records nothing when a purchase is refused — no money moved", () => {
    const request = { businessId: "grocery-a", item: "bread", priceCents: 350 };

    // A citizen who cannot afford the price.
    const brokeRecorder = new EconomicEventRecorder();
    const brokeCitizen = makeCitizen("citizen-1", 100);
    const broke = executePurchase(brokeCitizen, request, {
      businesses: new BusinessLedger(),
      stock: makeStock(),
      events: brokeRecorder,
    });
    expect(broke).toEqual({ ok: false, reason: "insufficient-funds" });
    expect(brokeRecorder.count()).toBe(0);

    // An empty shelf: the first buy succeeds and empties the shelf, so a
    // later affordable buy is refused — and only the success is recorded.
    const stockRecorder = new EconomicEventRecorder();
    const richCitizen = makeCitizen("citizen-2", 10000);
    const stockLedgers = {
      businesses: new BusinessLedger(),
      stock: makeStock(),
      events: stockRecorder,
    };
    const bought = executePurchase(richCitizen, request, stockLedgers);
    expect(bought).toEqual({ ok: true, priceCents: 350 });
    const refused = executePurchase(richCitizen, request, stockLedgers);
    expect(refused).toEqual({ ok: false, reason: "out-of-stock" });
    expect(stockRecorder.count()).toBe(1);
    expect(stockRecorder.recent()[0].type).toBe("purchase-completed");

    // An invalid price is refused before anything moves.
    const invalidRecorder = new EconomicEventRecorder();
    const invalid = executePurchase(
      makeCitizen("citizen-3", 10000),
      { businessId: "grocery-a", item: "bread", priceCents: -5 },
      {
        businesses: new BusinessLedger(),
        stock: makeStock(),
        events: invalidRecorder,
      }
    );
    expect(invalid).toEqual({ ok: false, reason: "invalid-price" });
    expect(invalidRecorder.count()).toBe(0);
  });

  it("changes nothing observable when no recorder is supplied", () => {
    const citizen = makeCitizen("citizen-1", 1000);
    const businesses = new BusinessLedger();
    const ledgers = { businesses, stock: makeStock() };

    const outcome = executePurchase(
      citizen,
      { businessId: "grocery-a", item: "bread", priceCents: 350 },
      ledgers
    );

    expect(outcome).toEqual({ ok: true, priceCents: 350 });
    expect(citizen.money.amount).toBe(650);
    expect(businesses.balanceOf("grocery-a")).toBe(350);
  });

  it("records an income-paid event when payIncome credits a citizen", () => {
    const citizen = makeCitizen("citizen-1", 0);
    const recorder = new EconomicEventRecorder();

    payIncome(citizen, { employer: "factory-b", amountCents: 12000 }, recorder);

    expect(citizen.money.amount).toBe(12000);
    expect(recorder.count()).toBe(1);
    expect(recorder.recent()[0]).toEqual({
      type: "income-paid",
      citizenId: "citizen-1",
      employer: "factory-b",
      amountCents: 12000,
    });
  });

  it("still pays income when no recorder is supplied", () => {
    const citizen = makeCitizen("citizen-1", 500);

    payIncome(citizen, { employer: "factory-b", amountCents: 12000 });

    expect(citizen.money.amount).toBe(12500);
  });
});
