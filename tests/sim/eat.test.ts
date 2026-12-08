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
  decideActivity,
  type DecisionContext,
} from "../../src/sim/decision/index.js";
import type { NeedKey } from "../../src/sim/needs/types.js";
import {
  eatActivity,
  HomePantry,
  ReservationLedger,
  type EatPhase,
} from "../../src/sim/activities/eat/index.js";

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

describe("eat decision", () => {
  it("a hungry citizen with enough money chooses to eat", () => {
    const ctx: DecisionContext = {
      needs: { ...ZERO_NEEDS, hunger: 0.9 },
      personality: null,
      homeBuildingId: "home",
      workBuildingId: null,
      money: 10,
      candidates: [
        { id: "home", type: "residential" },
        { id: "restaurant", type: "commercial" },
      ],
      seed: 1,
      decisionIndex: 0,
    };

    const decision = decideActivity(ctx);

    expect(decision.activityId).toBe("eat");
    expect(decision.destinationBuildingId).not.toBeNull();
  });

  it("eat is refused when the citizen cannot afford the meal", () => {
    const ctx: DecisionContext = {
      needs: { ...ZERO_NEEDS, hunger: 0.9 },
      personality: null,
      homeBuildingId: "home",
      workBuildingId: null,
      money: 0,
      candidates: [
        { id: "home", type: "residential" },
        { id: "restaurant", type: "commercial" },
      ],
      seed: 1,
      decisionIndex: 0,
    };

    const eatScore = decideActivity(ctx).scores.find(
      (score) => score.activityId === "eat"
    )!;
    expect(eatScore.eligible).toBe(false);
    expect(eatScore.ineligibleReason).toContain("afford");
  });
});

describe("eat activity (headless)", () => {
  it("restaurant dining reserves a seat on the way, consumes it, and frees it on exit", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const home = world.buildings[0];
    const restaurant = makeRestaurant(world);
    const citizen = makeCitizen("citizen-1", home.id, {
      ...world.buildings[0].entryPoint,
    });
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, restaurant],
      destinationId: restaurant.id,
      reservations: ledger,
      mealDurationSeconds: 1,
    });

    expect(activity.currentPhase).toBe("walking-to-destination");
    expect(activity.isRestaurantMeal).toBe(true);
    // The seat is booked before the citizen starts walking.
    expect(ledger.reservedCount(restaurant.id)).toBe(1);
    expect(ledger.isSeated(citizen.id, restaurant.id)).toBe(true);

    driveUntil(activity, "eating", 60);
    expect(activity.currentPhase).toBe("eating");
    // Dining consumed the reservation: the seat is now occupied, not reserved.
    expect(ledger.reservedCount(restaurant.id)).toBe(0);
    expect(ledger.occupiedCount(restaurant.id)).toBe(1);
    expect(tracker.isOccupied(citizen.id)).toBe(true);

    driveUntil(activity, "done", 10);
    expect(activity.currentPhase).toBe("done");
    // Leaving the restaurant frees the seat.
    expect(ledger.reservedCount(restaurant.id)).toBe(0);
    expect(ledger.occupiedCount(restaurant.id)).toBe(0);
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    const record = tracker.getHistory()[0];
    expect(record.buildingId).toBe(restaurant.id);
    expect(record.exitTime).not.toBeNull();
  });

  it("a restaurant at capacity refuses a new seat and the citizen stays put", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const home = world.buildings[0];
    const restaurant = makeRestaurant(world); // capacity 2.
    ledger.reserve("diner-a", restaurant);
    ledger.reserve("diner-b", restaurant);

    const startPos = { ...world.buildings[0].entryPoint };
    const citizen = makeCitizen("citizen-1", home.id, { ...startPos });
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, restaurant],
      destinationId: restaurant.id,
      reservations: ledger,
      mealDurationSeconds: 1,
    });

    // No seat: the activity is inert, and the ledger stays at capacity.
    expect(activity.currentPhase).toBe("done");
    expect(ledger.reservedCount(restaurant.id)).toBe(2);
    expect(ledger.isSeated(citizen.id, restaurant.id)).toBe(false);

    let time = 0;
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.position).toEqual(startPos);
    expect(citizen.needs.hunger).toBe(0);
    expect(tracker.getHistory()).toHaveLength(0);
  });

  it("home eating consumes one pantry unit and relieves hunger", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const pantry = new HomePantry();
    pantry.setStock("citizen-1", 3);
    const home = world.buildings[0];
    const citizen = makeCitizen("citizen-1", home.id, {
      ...world.buildings[1].entryPoint,
    });
    citizen.needs.hunger = 0.4;
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home],
      destinationId: home.id,
      pantry,
      mealDurationSeconds: 1,
    });

    expect(activity.isHomeMeal).toBe(true);
    driveUntil(activity, "eating", 60);
    expect(activity.currentPhase).toBe("eating");
    // Exactly one unit was consumed by this meal.
    expect(pantry.foodUnits("citizen-1")).toBe(2);

    driveUntil(activity, "done", 10);
    expect(activity.currentPhase).toBe("done");
    expect(tracker.isOccupied(citizen.id)).toBe(false);
  });

  it("with an empty pantry the citizen does not eat at home", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const pantry = new HomePantry(); // no stock for this citizen.
    const home = world.buildings[0];
    const startPos = { ...world.buildings[1].entryPoint };
    const citizen = makeCitizen("citizen-1", home.id, { ...startPos });
    citizen.needs.hunger = 0.5;
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home],
      destinationId: home.id,
      pantry,
      mealDurationSeconds: 1,
    });

    expect(activity.currentPhase).toBe("done");

    let time = 0;
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.position).toEqual(startPos);
    expect(citizen.needs.hunger).toBe(0.5); // No relief without food.
    expect(tracker.getHistory()).toHaveLength(0);
  });

  it("the hunger need drops while eating and never below zero", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const pantry = new HomePantry();
    pantry.setStock("citizen-1", 5);
    const home = world.buildings[0];
    const citizen = makeCitizen("citizen-1", home.id, {
      ...world.buildings[1].entryPoint,
    });
    citizen.needs.hunger = 0.3;
    const reliefRate = 0.1; // need units per simulated second.
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home],
      destinationId: home.id,
      pantry,
      hungerReliefRate: reliefRate,
      mealDurationSeconds: 10,
    });

    driveUntil(activity, "eating", 60);
    expect(citizen.needs.hunger).toBeCloseTo(0.3, 5); // Walking does not relieve.

    // Ten ticks of eating at the configured rate.
    let time = 60;
    for (let i = 0; i < 10; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.needs.hunger).toBeCloseTo(0.3 - reliefRate * 1, 5);

    // Eating long enough drives the need to exactly zero, no further.
    for (let i = 0; i < 200; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.needs.hunger).toBe(0);
  });

  it("a non-home residential destination is treated as a restaurant visit", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const home = world.buildings[0];
    // Residential, but not this citizen's home — and it has seats, so the
    // restaurant path can book one.
    const elsewhere: Building = {
      ...home,
      id: "home-elsewhere",
      capacity: 1,
    };
    const citizen = makeCitizen("citizen-1", "some-other-home", {
      ...world.buildings[1].entryPoint,
    });
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, elsewhere],
      destinationId: elsewhere.id,
      reservations: ledger,
      mealDurationSeconds: 1,
    });

    expect(activity.isRestaurantMeal).toBe(true);
    expect(activity.isHomeMeal).toBe(false);
    expect(ledger.reservedCount(elsewhere.id)).toBe(1);
  });
});
