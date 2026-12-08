import { describe, it, expect } from "vitest";
import type { Citizen, Position } from "../../src/core/types/index.js";
import { createWorld } from "../../src/sim/world.js";
import { OccupancyTracker } from "../../src/sim/occupancy.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import {
  workActivity,
  type WorkActivity,
} from "../../src/sim/activities/work/index.js";
import { payIncome } from "../../src/sim/economy/finance/index.js";

const DT = 0.1;

/** Builds a citizen entity directly, so the test controls every field. */
function makeCitizen(
  id: string,
  homeBuildingId: string | null,
  workBuildingId: string | null,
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
    workBuildingId,
  };
}

/**
 * Drives the activity at the given hour until the predicate holds or the
 * time budget runs out.
 */
function driveUntil(
  activity: WorkActivity,
  hour: number,
  predicate: () => boolean,
  maxSeconds: number
): void {
  let time = 0;
  while (time < maxSeconds && !predicate()) {
    activity.update(DT, time, hour);
    time += DT;
  }
}

/**
 * Advances the activity by `DT` at the given hour `n` times.
 */
function advanceAtHour(
  activity: WorkActivity,
  hour: number,
  ticks: number
): void {
  for (let i = 0; i < ticks; i++) {
    activity.update(DT, i * DT, hour);
  }
}

describe("personal finance (headless)", () => {
  it("citizens hold money as a typed balance", () => {
    const citizen = makeCitizen("citizen-1", null, null, { x: 0, y: 0, z: 0 });
    expect(citizen.money).toEqual({ amount: 0, currency: "USD" });
  });

  it("a completed work day transfers the wage exactly once", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const workplace = world.buildings[1];
    const wageCents = 8550; // $85.50, integer cents.
    const citizen = makeCitizen(
      "citizen-1",
      home.id,
      workplace.id,
      { ...home.entryPoint },
      100
    );
    const activity = workActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
      wage: { employer: workplace.id, amountCents: wageCents },
    });

    // Before the work day ends: nothing is paid.
    driveUntil(activity, 9, () => activity.currentPhase === "working", 120);
    expect(citizen.money.amount).toBe(100);

    // The end hour closes the work day and the wage lands in the balance.
    advanceAtHour(activity, 16.9, 10);
    expect(activity.currentPhase).toBe("working");
    expect(citizen.money.amount).toBe(100);
    activity.update(DT, 1, 17); // The work day ends at the end hour.
    expect(activity.currentPhase).toBe("returning-home");
    expect(citizen.money.amount).toBe(100 + wageCents);
    expect(citizen.money.currency).toBe("USD");
    expect(Number.isInteger(citizen.money.amount)).toBe(true);

    // The citizen arrives home and the wage is credited exactly once.
    driveUntil(
      activity,
      18,
      () => activity.currentPhase === "arrived-home",
      400
    );
    expect(citizen.money.amount).toBe(100 + wageCents);
  });

  it("a completed work day pays nothing without a wage dep", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const workplace = world.buildings[1];
    const citizen = makeCitizen("citizen-1", home.id, workplace.id, {
      ...home.entryPoint,
    });
    const activity = workActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    driveUntil(activity, 9, () => activity.currentPhase === "working", 120);
    advanceAtHour(activity, 16.9, 10);
    activity.update(DT, 1, 17);

    expect(citizen.money.amount).toBe(0);
  });

  it("an idle citizen without a workplace earns nothing", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const citizen = makeCitizen(
      "citizen-1",
      world.buildings[0].id,
      null,
      { ...world.buildings[0].entryPoint },
      500
    );
    const activity = workActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
      wage: { employer: "employer-x", amountCents: 8550 },
    });

    // A whole work day with no workplace: the citizen stays idle and
    // the balance is untouched even though a wage dep exists.
    let time = 0;
    for (let i = 0; i < 300; i++) {
      activity.update(DT, time, 12);
      time += DT;
    }

    expect(activity.currentPhase).toBe("idle");
    expect(citizen.money.amount).toBe(500);
  });

  it("payIncome credits integer cents in the citizen's currency", () => {
    const citizen = makeCitizen(
      "citizen-1",
      null,
      null,
      { x: 0, y: 0, z: 0 },
      1200
    );
    payIncome(citizen, { employer: "employer-1", amountCents: 3050 });
    expect(citizen.money).toEqual({ amount: 4250, currency: "USD" });
    expect(Number.isInteger(citizen.money.amount)).toBe(true);
  });
});
