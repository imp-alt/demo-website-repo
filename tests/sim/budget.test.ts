import { describe, it, expect } from "vitest";
import {
  MunicipalBudget,
  type CityFinancesState,
  type MunicipalServiceState,
} from "../../src/sim/municipal/budget/index.js";

function finances(budget: MunicipalBudget): CityFinancesState {
  return budget.finances();
}

function service(
  budget: MunicipalBudget,
  serviceId: string
): MunicipalServiceState {
  const state = budget.serviceOf(serviceId);
  if (!state) {
    throw new Error(`service ${serviceId} is not registered`);
  }
  return state;
}

describe("municipal budget (headless)", () => {
  it("taxes and fees accumulate into the balance and per-kind totals", () => {
    const budget = new MunicipalBudget();
    expect(finances(budget)).toEqual({
      balanceCents: 0,
      taxIncomeCents: 0,
      feeIncomeCents: 0,
      totalIncomeCents: 0,
      totalSpentCents: 0,
      disrupted: false,
    });

    budget.recordIncome("tax", 1200);
    budget.recordIncome("fee", 350);
    budget.recordIncome("tax", 800);

    const state = finances(budget);
    expect(state.taxIncomeCents).toBe(2000);
    expect(state.feeIncomeCents).toBe(350);
    expect(state.totalIncomeCents).toBe(2350);
    expect(state.balanceCents).toBe(2350);
    expect(state.disrupted).toBe(false);
  });

  it("registered services spend over advances, with fractional rates carrying whole cents", () => {
    const budget = new MunicipalBudget();
    budget.recordIncome("tax", 10000);
    budget.registerService("streetlight-grid", 3); // 3 cents per second.
    budget.registerService("night-sweep", 0.5); // half a cent per second.

    budget.advance(1);
    expect(service(budget, "streetlight-grid").spentCents).toBe(3);
    expect(service(budget, "night-sweep").spentCents).toBe(0);

    // The half-cent rate needs two seconds before a whole cent is spent.
    budget.advance(1);
    expect(service(budget, "night-sweep").spentCents).toBe(1);
    expect(finances(budget).totalSpentCents).toBe(7);
    expect(finances(budget).balanceCents).toBe(10000 - 7);

    budget.advance(4);
    expect(service(budget, "streetlight-grid").spentCents).toBe(18);
    expect(service(budget, "night-sweep").spentCents).toBe(3);
    expect(finances(budget).totalSpentCents).toBe(21);

    // Whole-cent invariant: even odd durations never bank fractions.
    budget.advance(0.9);
    for (const s of budget.allServices()) {
      expect(Number.isInteger(s.spentCents)).toBe(true);
    }
  });

  it("a disruption makes services unfunded and stopping their spending, and restore resumes them", () => {
    const budget = new MunicipalBudget();
    budget.recordIncome("tax", 5000);
    budget.registerService("clinic", 2);
    budget.advance(3);
    expect(service(budget, "clinic").funded).toBe(true);
    expect(service(budget, "clinic").spentCents).toBe(6);

    budget.triggerDisruption(10);
    expect(finances(budget).disrupted).toBe(true);
    expect(service(budget, "clinic").funded).toBe(false);
    expect(finances(budget).balanceCents).toBe(5000 - 6);

    // While disrupted, advancing spends nothing and touches no ledger.
    budget.advance(5);
    expect(service(budget, "clinic").spentCents).toBe(6);
    expect(finances(budget).totalSpentCents).toBe(6);
    expect(finances(budget).balanceCents).toBe(5000 - 6);

    // Income is unaffected by the disruption.
    budget.recordIncome("fee", 100);
    expect(finances(budget).balanceCents).toBe(5000 - 6 + 100);

    const history = budget.disruptionHistory();
    expect(history.length).toBe(1);
    expect(history[0].startedAt).toBe(10);
    expect(history[0].endedAt).toBe(null); // still in progress.

    // Restoring funding ends the disruption and spending resumes.
    budget.restoreFunding(20);
    expect(finances(budget).disrupted).toBe(false);
    expect(service(budget, "clinic").funded).toBe(true);

    budget.advance(2);
    expect(service(budget, "clinic").spentCents).toBe(10);
    expect(finances(budget).totalSpentCents).toBe(10);

    const closed = budget.disruptionHistory();
    expect(closed.length).toBe(1);
    expect(closed[0].endedAt).toBe(20);
  });

  it("snapshots are copies that later entries never change", () => {
    const budget = new MunicipalBudget();
    budget.recordIncome("tax", 500);
    budget.registerService("depot", 1);
    budget.advance(2);

    const before = finances(budget);
    const serviceBefore = service(budget, "depot");
    budget.recordIncome("fee", 700);
    budget.advance(3);

    expect(before.balanceCents).toBe(500 - 2);
    expect(before.feeIncomeCents).toBe(0);
    expect(serviceBefore.spentCents).toBe(2);
    expect(finances(budget).feeIncomeCents).toBe(700);
    expect(service(budget, "depot").spentCents).toBe(5);
  });

  it("refuses invalid inputs without changing state", () => {
    const budget = new MunicipalBudget();
    budget.recordIncome("tax", 1000);
    budget.registerService("pool", 2);
    budget.advance(1);
    const before = finances(budget);
    const serviceBefore = service(budget, "pool");

    // Bad income kinds and amounts change nothing.
    budget.recordIncome("" as "tax", 500);
    budget.recordIncome("royalty" as "tax", 500);
    budget.recordIncome("tax", -1);
    budget.recordIncome("tax", 10.5);
    budget.recordIncome("tax", Number.NaN);
    expect(finances(budget)).toEqual(before);

    // Bad ids and rates change nothing.
    budget.registerService("", 5);
    budget.registerService("pool", -1);
    budget.registerService("pool", Number.POSITIVE_INFINITY);
    expect(service(budget, "pool")).toEqual(serviceBefore);
    expect(budget.allServices().length).toBe(1);

    // Bad durations change nothing.
    budget.advance(-1);
    budget.advance(Number.POSITIVE_INFINITY);
    expect(finances(budget)).toEqual(before);

    // Disruption times must be valid too.
    budget.triggerDisruption(-5);
    expect(budget.disruptionHistory().length).toBe(0);
    expect(finances(budget).disrupted).toBe(false);
    budget.restoreFunding(-5);
    expect(budget.disruptionHistory().length).toBe(0);
  });
});
