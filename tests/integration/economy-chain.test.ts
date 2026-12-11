import { beforeEach, describe, expect, it } from "vitest";
import type { Citizen, Position } from "../../src/core/types/index.js";
import { createWorld } from "../../src/sim/world.js";
import { createScaleCityWorld } from "../../src/sim/population.js";
import { OccupancyTracker } from "../../src/sim/occupancy.js";
import {
  workActivity,
  DEFAULT_WORK_SCHEDULE,
} from "../../src/sim/activities/work/index.js";
import { GroceryStock } from "../../src/sim/activities/shop/stock.js";
import { EmploymentTracker } from "../../src/sim/economy/employment/index.js";
import { payIncome } from "../../src/sim/economy/finance/index.js";
import { BusinessFinances } from "../../src/sim/economy/business/index.js";
import {
  BusinessLedger,
  executePurchase,
} from "../../src/sim/economy/purchase/index.js";
import { EconomicEventRecorder } from "../../src/sim/events/economic/index.js";
import { resetPathCache } from "./fixtures.js";

/** Tick duration used to drive activities headlessly, in seconds. */
const DT = 0.1;

/** One shift's wage, in integer cents. */
const WAGE_CENTS = 2500;

beforeEach(() => {
  resetPathCache();
});

/** Builds a citizen entity directly, so the test controls every field. */
function makeCitizen(
  id: string,
  homeBuildingId: string | null,
  workBuildingId: string | null,
  position: Position,
  amountCents: number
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
    workBuildingId,
  };
}

describe("employment chain over world entities", () => {
  it("employees take posted jobs, work the shift, and are paid exactly one wage", () => {
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const employment = new EmploymentTracker();
    const home = world.buildings[0];
    const workplace = world.buildings[1];

    // The employer posts a vacancy; the unemployed citizen fills it.
    expect(employment.openVacancy(workplace.id, "position-1")).toBe(true);
    const worker = makeCitizen(
      "worker-1",
      home.id,
      null,
      { ...home.entryPoint },
      0
    );
    const report = employment.seekJob(worker);
    expect(report.filled).toBe(true);
    expect(report.businessId).toBe(workplace.id);
    expect(report.positionId).toBe("position-1");
    expect(report.reason).toBeNull();
    expect(worker.workBuildingId).toBe(workplace.id);
    expect(employment.employmentOf(worker.id)).toEqual({
      citizenId: worker.id,
      businessId: workplace.id,
      positionId: "position-1",
    });

    // No duplication in the job market: the position cannot be reposted and
    // cannot be taken twice; a second seeker finds nothing open.
    expect(employment.openVacancy(workplace.id, "position-1")).toBe(false);
    const secondSeek = employment.seekJob(
      makeCitizen("worker-2", home.id, null, { ...home.entryPoint }, 0)
    );
    expect(secondSeek.filled).toBe(false);
    expect(secondSeek.reason).toBe("no open vacancies");
    expect(employment.listEmployedCitizenIds()).toEqual([worker.id]);

    // The employed citizen works the real day on the real schedule: before
    // the opening hour nobody moves, at the opening hour the commute runs,
    // and arrival opens the work shift with an occupancy record.
    const activity = workActivity(worker, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
      wage: { employer: workplace.id, amountCents: WAGE_CENTS },
    });
    let time = 0;
    for (let i = 0; i < 10; i += 1) {
      activity.update(DT, time, 8);
      time += DT;
    }
    expect(activity.currentPhase).toBe("walking-to-work");
    expect(worker.position).toEqual(home.entryPoint);
    expect(tracker.getHistory()).toHaveLength(0);
    expect(worker.money.amount).toBe(0);

    while (activity.currentPhase !== "working" && time < 120) {
      activity.update(DT, time, DEFAULT_WORK_SCHEDULE.startHour);
      time += DT;
    }
    expect(activity.currentPhase).toBe("working");
    expect(tracker.getOccupants(workplace)).toEqual([worker.id]);
    expect(worker.position).toEqual(workplace.entryPoint);

    // Mid-shift the citizen still stands at the workplace, unpaid.
    for (let i = 0; i < 50; i += 1) {
      activity.update(DT, time, 12);
      time += DT;
    }
    expect(activity.currentPhase).toBe("working");
    expect(worker.money.amount).toBe(0);

    // The end hour closes the work day: the record ends and the wage lands.
    activity.update(DT, time, DEFAULT_WORK_SCHEDULE.endHour);
    expect(activity.currentPhase).toBe("returning-home");
    expect(worker.money.amount).toBe(WAGE_CENTS);
    const record = tracker.getHistory()[0];
    expect(record.citizenId).toBe(worker.id);
    expect(record.buildingId).toBe(workplace.id);
    expect(record.exitTime).not.toBeNull();
    expect(tracker.getOccupants(workplace)).toEqual([]);
    expect(worker.position).toEqual(workplace.exitPoint);

    // A direct employer payment lands the same way and records its cause
    // context exactly once in the economic event log.
    const recorder = new EconomicEventRecorder();
    payIncome(
      worker,
      { employer: workplace.id, amountCents: WAGE_CENTS },
      recorder
    );
    expect(worker.money.amount).toBe(WAGE_CENTS * 2);
    expect(recorder.count()).toBe(1);
    const income = recorder.ofCitizen(worker.id)[0];
    expect(income.type).toBe("income-paid");
    expect(income.employer).toBe(workplace.id);
    expect(income.amountCents).toBe(WAGE_CENTS);
  });
});

describe("purchase chain over world entities", () => {
  it("purchases move money and stock together, and refusals move nothing", () => {
    const world = createWorld();
    const store = world.buildings[1];
    const stock = new GroceryStock();
    stock.seed(store.id, ["bread"], 2);
    const ledger = new BusinessLedger();
    const finances = new BusinessFinances();
    const recorder = new EconomicEventRecorder();
    const ledgers = { businesses: ledger, stock, finances, events: recorder };

    const shopper = makeCitizen(
      "shopper-1",
      world.buildings[0].id,
      null,
      { ...store.entryPoint },
      2000
    );
    const request = { businessId: store.id, item: "bread", priceCents: 500 };

    // A successful purchase is one atomic transaction: the price moves from
    // the citizen to the business ledger and one unit leaves the shelf.
    const first = executePurchase(shopper, request, ledgers);
    expect(first).toEqual({ ok: true, priceCents: 500 });
    expect(shopper.money.amount).toBe(1500);
    expect(ledger.balanceOf(store.id)).toBe(500);
    expect(stock.unitsOf(store.id, "bread")).toBe(1);
    expect(recorder.count()).toBe(1);
    const purchase = recorder.ofCitizen(shopper.id)[0];
    expect(purchase.type).toBe("purchase-completed");
    expect(purchase.item).toBe("bread");
    expect(purchase.priceCents).toBe(500);

    const second = executePurchase(shopper, request, ledgers);
    expect(second.ok).toBe(true);
    expect(stock.unitsOf(store.id, "bread")).toBe(0);
    expect(ledger.balanceOf(store.id)).toBe(1000);

    // Out of stock: the third purchase is refused with nothing moved.
    const beforeRefusal = {
      money: shopper.money.amount,
      balance: ledger.balanceOf(store.id),
      units: stock.unitsOf(store.id, "bread"),
      events: recorder.count(),
    };
    const emptyShelf = executePurchase(shopper, request, ledgers);
    expect(emptyShelf).toEqual({ ok: false, reason: "out-of-stock" });
    expect(shopper.money.amount).toBe(beforeRefusal.money);
    expect(ledger.balanceOf(store.id)).toBe(beforeRefusal.balance);
    expect(stock.unitsOf(store.id, "bread")).toBe(beforeRefusal.units);
    expect(recorder.count()).toBe(beforeRefusal.events);

    // Insufficient funds: restocked but unaffordable — again nothing moves.
    stock.seed(store.id, ["bread"], 5);
    const tooPricey = executePurchase(
      shopper,
      { ...request, priceCents: 5000 },
      ledgers
    );
    expect(tooPricey).toEqual({ ok: false, reason: "insufficient-funds" });
    expect(shopper.money.amount).toBe(beforeRefusal.money);
    expect(ledger.balanceOf(store.id)).toBe(beforeRefusal.balance);
    expect(stock.unitsOf(store.id, "bread")).toBe(5);

    // Conservation across the whole chain: every cent that left the citizen
    // sits in the business ledger, and cumulative revenue tracked what the
    // two completed purchases actually paid.
    expect(shopper.money.amount + ledger.balanceOf(store.id)).toBe(2000);
    expect(finances.financesOf(store.id)?.revenueCents).toBe(1000);
  });
});

describe("no duplication across the interconnected chains", () => {
  it("keeps population identities unique", () => {
    const world = createScaleCityWorld({ seed: 31, population: 12 });
    const ids = world.citizens.map((citizen) => citizen.id);
    expect(ids).toHaveLength(12);
    expect(new Set(ids).size).toBe(12);
    expect(
      world.citizens.every((citizen) => citizen.homeBuildingId !== null)
    ).toBe(true);
  });

  it("applies each transaction, job fill, and occupancy entry exactly once", () => {
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const employment = new EmploymentTracker();
    const stock = new GroceryStock();
    stock.seed("building-b", ["bread"], 1);
    const ledger = new BusinessLedger();
    const recorder = new EconomicEventRecorder();
    const ledgers = { businesses: ledger, stock, events: recorder };

    // Jobs: one fill per citizen, one post per position.
    employment.openVacancy("building-b", "position-1");
    const worker = makeCitizen(
      "worker-1",
      "building-a",
      null,
      { x: 0, y: 0, z: 0 },
      500
    );
    expect(employment.seekJob(worker).filled).toBe(true);
    const repeatSeek = employment.seekJob(worker);
    expect(repeatSeek.filled).toBe(false);
    expect(repeatSeek.reason).toBe("already employed");
    expect(
      employment.vacancyStateOf("building-b")?.filledPositions
    ).toHaveLength(1);

    // Occupancy: a duplicate entry is ignored, a mismatched exit is a no-op,
    // so exactly one record ever exists per citizen stay.
    const building = world.buildings[1];
    expect(tracker.enterBuilding(worker, building, 0)).toBe(true);
    expect(tracker.enterBuilding(worker, building, 0.5)).toBe(false);
    expect(tracker.exitBuilding(worker, world.buildings[0], 1)).toBe(false);
    expect(tracker.getHistory()).toHaveLength(1);
    expect(tracker.getRecord(worker.id)?.buildingId).toBe(building.id);
    expect(tracker.exitBuilding(worker, building, 2)).toBe(true);
    expect(tracker.getHistory()).toHaveLength(1);

    // Transactions: the single stocked unit sells once; every later attempt
    // with the same balance is refused and leaves all ledgers untouched.
    const buyer = makeCitizen(
      "buyer-1",
      "building-a",
      null,
      { x: 0, y: 0, z: 0 },
      500
    );
    const request = {
      businessId: "building-b",
      item: "bread",
      priceCents: 500,
    };
    expect(executePurchase(buyer, request, ledgers).ok).toBe(true);
    expect(buyer.money.amount).toBe(0);
    expect(ledger.balanceOf("building-b")).toBe(500);
    expect(stock.unitsOf("building-b", "bread")).toBe(0);
    const replay = executePurchase(buyer, request, ledgers);
    expect(replay.ok).toBe(false);
    expect(buyer.money.amount).toBe(0);
    expect(ledger.balanceOf("building-b")).toBe(500);
    expect(recorder.count()).toBe(1);
  });
});
