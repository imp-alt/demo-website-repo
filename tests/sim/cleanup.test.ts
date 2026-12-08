import { describe, it, expect } from "vitest";
import type {
  Building,
  Citizen,
  Position,
} from "../../src/core/types/index.js";
import { createWorld } from "../../src/sim/world.js";
import { OccupancyTracker } from "../../src/sim/occupancy.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import type { DecisionContext } from "../../src/sim/decision/index.js";
import type { NeedKey } from "../../src/sim/needs/types.js";
import {
  eatActivity,
  ReservationLedger,
  type EatPhase,
} from "../../src/sim/activities/eat/index.js";
import {
  cancelActivity,
  redecideAfterCancellation,
} from "../../src/sim/activities/cleanup/index.js";

const DT = 0.1;

const ZERO_NEEDS: Record<NeedKey, number> = {
  hunger: 0,
  thirst: 0,
  energy: 0,
  hygiene: 0,
  comfort: 0,
  social: 0,
  leisure: 0,
};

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
    needs: { ...ZERO_NEEDS },
    money: { amount: 0, currency: "USD" },
    currentActivity: null,
    homeBuildingId,
    workBuildingId: null,
  };
}

/**
 * A restaurant at building B's location (so the reference-slice nav graph
 * reaches it) with a non-zero seat capacity: createBuilding leaves capacity
 * at 0, and a restaurant with no seats can never dine anyone.
 */
function makeRestaurant(world: ReturnType<typeof createWorld>): Building {
  const b = world.buildings[1];
  return {
    id: "restaurant-b",
    type: "commercial",
    position: { ...b.position },
    entryPoint: { ...b.entryPoint },
    exitPoint: { ...b.exitPoint },
    capacity: 2,
    occupants: [],
  };
}

/** Drives the activity until it reaches the given phase or the budget ends. */
function driveUntil(
  activity: { update(dt: number, time: number): void; currentPhase: EatPhase },
  phase: EatPhase,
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

describe("cancelActivity", () => {
  it("an interrupted walk releases the reserved seat and leaves the citizen outside", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const home = world.buildings[0];
    const restaurant = makeRestaurant(world);
    const startPos = { ...home.entryPoint };
    const citizen = makeCitizen("citizen-1", home.id, { ...startPos });
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, restaurant],
      destinationId: restaurant.id,
      reservations: ledger,
      mealDurationSeconds: 60,
    });

    // The seat is booked before the citizen starts walking.
    expect(activity.currentPhase).toBe("walking-to-destination");
    expect(ledger.reservedCount(restaurant.id)).toBe(1);
    expect(ledger.isSeated(citizen.id, restaurant.id)).toBe(true);

    const report = cancelActivity(
      {
        citizen,
        tracker,
        buildings: [home, restaurant],
        reservations: ledger,
        destination: restaurant,
      },
      "destination-closed",
      5
    );

    expect(report.reason).toBe("destination-closed");
    expect(report.seatReleased).toBe(true);
    expect(report.occupancyClosed).toBe(false);
    // The seat is back to the baseline: nothing held for the citizen.
    expect(ledger.reservedCount(restaurant.id)).toBe(0);
    expect(ledger.isSeated(citizen.id, restaurant.id)).toBe(false);
    // The citizen was walking, so they stay where they were: no entry
    // record was ever created and no teleport happens.
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    expect(citizen.position).toEqual(startPos);
  });

  it("an interrupted stay inside the destination closes the occupancy record", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const home = world.buildings[0];
    const restaurant = makeRestaurant(world);
    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, restaurant],
      destinationId: restaurant.id,
      reservations: ledger,
      mealDurationSeconds: 1,
    });

    const enteredAt = driveUntil(activity, "eating", 60);
    expect(activity.currentPhase).toBe("eating");
    // Dining consumed the reservation: the held seat is now occupied.
    expect(ledger.occupiedCount(restaurant.id)).toBe(1);
    expect(tracker.isOccupied(citizen.id)).toBe(true);

    const cancelTime = enteredAt + DT;
    const report = cancelActivity(
      {
        citizen,
        tracker,
        buildings: [home, restaurant],
        reservations: ledger,
        destination: restaurant,
      },
      "destination-unreachable",
      cancelTime
    );

    expect(report.reason).toBe("destination-unreachable");
    // The occupied seat is freed and the open record is closed.
    expect(report.seatReleased).toBe(true);
    expect(report.occupancyClosed).toBe(true);
    expect(ledger.occupiedCount(restaurant.id)).toBe(0);
    expect(ledger.reservedCount(restaurant.id)).toBe(0);
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    const record = tracker.getHistory()[0];
    expect(record.buildingId).toBe(restaurant.id);
    expect(record.exitTime).toBe(cancelTime);
    // The citizen stands at the exit point, the same place a finished
    // meal would leave them.
    expect(citizen.position).toEqual(restaurant.exitPoint);
  });

  it("a repeat cancel and a cancel with nothing held are no-ops", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const home = world.buildings[0];
    const restaurant = makeRestaurant(world);
    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });
    const target = {
      citizen,
      tracker,
      buildings: [home, restaurant],
      reservations: ledger,
      destination: restaurant,
    };

    // Nothing held: no seat, no open record. Both flags stay false and
    // the ledger is untouched.
    const empty = cancelActivity(target, "destination-full", 1);
    expect(empty.seatReleased).toBe(false);
    expect(empty.occupancyClosed).toBe(false);
    expect(empty.reason).toBe("destination-full");
    expect(ledger.reservedCount(restaurant.id)).toBe(0);

    // Hold a seat, cancel once, then cancel again: only the first cancel
    // releases anything.
    expect(ledger.reserve(citizen.id, restaurant)).toBe(true);
    const first = cancelActivity(target, "destination-closed", 2);
    expect(first.seatReleased).toBe(true);
    expect(first.occupancyClosed).toBe(false);

    const second = cancelActivity(target, "destination-closed", 3);
    expect(second.seatReleased).toBe(false);
    expect(second.occupancyClosed).toBe(false);
    expect(ledger.reservedCount(restaurant.id)).toBe(0);
    expect(ledger.isSeated(citizen.id, restaurant.id)).toBe(false);
  });
});

describe("redecideAfterCancellation", () => {
  const hungryContext = (
    candidates: readonly { id: string; type: string }[]
  ): DecisionContext => ({
    needs: { ...ZERO_NEEDS, hunger: 0.9 },
    personality: null,
    homeBuildingId: "home",
    workBuildingId: null,
    money: 10,
    candidates,
    seed: 1,
    decisionIndex: 1,
  });

  it("the next decision does not re-target the interrupted destination", () => {
    const context = hungryContext([
      { id: "home", type: "residential" },
      { id: "restaurant-a", type: "commercial" },
      { id: "restaurant-b", type: "commercial" },
    ]);

    const decision = redecideAfterCancellation(context, "restaurant-a");

    // The hungry citizen still chooses to eat, but never at the place
    // that interrupted them.
    expect(decision.activityId).toBe("eat");
    expect(decision.destinationBuildingId).not.toBeNull();
    expect(decision.destinationBuildingId).not.toBe("restaurant-a");
    // The context is not mutated: the filter is a fresh array.
    expect(context.candidates).toHaveLength(3);
  });

  it("with no remaining candidate the re-decision stays put instead of retrying", () => {
    const context = hungryContext([{ id: "restaurant-a", type: "commercial" }]);

    const decision = redecideAfterCancellation(context, "restaurant-a");

    // No candidate can host the activity, so the destination is null —
    // the citizen stays put rather than walking back into the failure.
    expect(decision.destinationBuildingId).toBeNull();
    // The decision stays inspectable: the full score ranking is kept.
    expect(decision.scores.length).toBeGreaterThan(0);
    expect(decision.reasons.length).toBeGreaterThan(0);
  });

  it("passes the context through untouched when nothing was interrupted", () => {
    const context = hungryContext([
      { id: "home", type: "residential" },
      { id: "restaurant-a", type: "commercial" },
    ]);

    const decision = redecideAfterCancellation(context, null);

    expect(decision.destinationBuildingId).not.toBeNull();
  });
});

describe("interrupted activity cleanup (no leaked state)", () => {
  it("a full interrupt-then-redecide cycle leaves no held resources", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const home = world.buildings[0];
    const restaurant = makeRestaurant(world);
    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });

    // Baseline: nothing held before the activity starts.
    expect(ledger.reservedCount(restaurant.id)).toBe(0);
    expect(ledger.occupiedCount(restaurant.id)).toBe(0);
    expect(tracker.isOccupied(citizen.id)).toBe(false);

    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, restaurant],
      destinationId: restaurant.id,
      reservations: ledger,
      mealDurationSeconds: 60,
    });
    // The citizen is mid-walk with a seat held when the interruption hits.
    activity.update(DT, 0);
    expect(ledger.isSeated(citizen.id, restaurant.id)).toBe(true);

    cancelActivity(
      {
        citizen,
        tracker,
        buildings: [home, restaurant],
        reservations: ledger,
        destination: restaurant,
      },
      "destination-full",
      1
    );

    // Ledger back to baseline.
    expect(ledger.reservedCount(restaurant.id)).toBe(0);
    expect(ledger.occupiedCount(restaurant.id)).toBe(0);
    expect(ledger.isSeated(citizen.id, restaurant.id)).toBe(false);
    // No open occupancy record anywhere in the history.
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    for (const record of tracker.getHistory()) {
      expect(record.exitTime).not.toBeNull();
    }

    // The citizen re-decides cleanly: the next decision does not target
    // the interrupted restaurant.
    const decision = redecideAfterCancellation(
      {
        needs: { ...ZERO_NEEDS, hunger: 0.9 },
        personality: null,
        homeBuildingId: home.id,
        workBuildingId: null,
        money: 10,
        candidates: [
          { id: home.id, type: home.type },
          { id: restaurant.id, type: restaurant.type },
        ],
        seed: 42,
        decisionIndex: 1,
      },
      restaurant.id
    );
    expect(decision.destinationBuildingId).not.toBe(restaurant.id);
  });
});
