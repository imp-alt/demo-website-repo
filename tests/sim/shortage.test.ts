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
  eatActivity,
  ReservationLedger,
  type EatPhase,
} from "../../src/sim/activities/eat/index.js";
import { ShortageTracker } from "../../src/sim/economy/shortage/index.js";
import type { NeedKey } from "../../src/sim/needs/types.js";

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
function makeRestaurant(
  world: ReturnType<typeof createWorld>,
  id: string
): Building {
  const b = world.buildings[1];
  return {
    id,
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

describe("ShortageTracker", () => {
  it("derive isServing from the stock: serving while stocked, short at zero", () => {
    const tracker = new ShortageTracker();
    tracker.register("restaurant-a", ["meal", "bread"]);

    // Registered at zero stock: not serving.
    expect(tracker.isServing("restaurant-a")).toBe(false);

    tracker.setStock("restaurant-a", "meal", 5);
    tracker.setStock("restaurant-a", "bread", 2);
    expect(tracker.isServing("restaurant-a")).toBe(true);

    // Draining any one ingredient stops service.
    tracker.setStock("restaurant-a", "bread", 0);
    expect(tracker.isServing("restaurant-a")).toBe(false);
    expect(tracker.missingIngredientsOf("restaurant-a")).toEqual(["bread"]);

    // Restocking is what resumes service.
    tracker.restock("restaurant-a", "bread", 3);
    expect(tracker.isServing("restaurant-a")).toBe(true);
  });

  it("consume gives up one unit and refuses empty or untracked stock", () => {
    const tracker = new ShortageTracker();
    tracker.register("restaurant-a", ["meal"]);
    tracker.setStock("restaurant-a", "meal", 2);

    expect(tracker.consume("restaurant-a", "meal")).toBe(true);
    expect(tracker.stockOf("restaurant-a", "meal")).toBe(1);
    expect(tracker.consume("restaurant-a", "meal")).toBe(true);
    expect(tracker.stockOf("restaurant-a", "meal")).toBe(0);

    // An empty stock refuses without going negative; an untracked
    // ingredient and an unknown business refuse too.
    expect(tracker.consume("restaurant-a", "meal")).toBe(false);
    expect(tracker.stockOf("restaurant-a", "meal")).toBe(0);
    expect(tracker.consume("restaurant-a", "soup")).toBe(false);
    expect(tracker.consume("restaurant-unknown", "meal")).toBe(false);
  });

  it("an unmodelled business is never shown short, and invalid inputs change nothing", () => {
    const tracker = new ShortageTracker();
    expect(tracker.isServing("restaurant-unknown")).toBe(true);
    expect(tracker.stockStateOf("restaurant-unknown")).toBeNull();

    tracker.register("restaurant-a", ["meal"]);
    tracker.setStock("restaurant-a", "meal", 4);

    // Refused inputs leave the stock untouched.
    tracker.register("", ["meal"]);
    tracker.register("restaurant-b", [""]);
    tracker.setStock("restaurant-a", "meal", -1);
    tracker.setStock("restaurant-a", "soup", 5);
    tracker.restock("restaurant-a", "meal", -2);
    expect(tracker.stockOf("restaurant-a", "meal")).toBe(4);
    expect(tracker.listBusinessIds()).toEqual(["restaurant-a"]);
  });
});

describe("eat activity under supply shortage (headless)", () => {
  it("a stocked restaurant serves and each meal depletes one ingredient unit", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const shortage = new ShortageTracker();
    const home = world.buildings[0];
    const restaurant = makeRestaurant(world, "restaurant-b");
    shortage.register(restaurant.id, ["meal"]);
    shortage.setStock(restaurant.id, "meal", 3);

    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });
    citizen.needs.hunger = 0.5;
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, restaurant],
      destinationId: restaurant.id,
      reservations: ledger,
      shortage,
      mealIngredient: "meal",
      mealDurationSeconds: 1,
    });

    expect(activity.currentPhase).toBe("walking-to-destination");
    driveUntil(activity, "eating", 60);
    expect(activity.currentPhase).toBe("eating");
    // The served meal consumed exactly one ingredient unit.
    expect(shortage.stockOf(restaurant.id, "meal")).toBe(2);
    expect(tracker.isOccupied(citizen.id)).toBe(true);

    driveUntil(activity, "done", 10);
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    // Hunger was relieved by the meal that the ingredients bought.
    expect(citizen.needs.hunger).toBeLessThan(0.5);
  });

  it("a restaurant drained of ingredients stops serving and the citizen ends inert", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const shortage = new ShortageTracker();
    const home = world.buildings[0];
    const restaurant = makeRestaurant(world, "restaurant-b");
    shortage.register(restaurant.id, ["meal"]);
    // No stock: the gate reports the restaurant not serving.
    expect(shortage.isServing(restaurant.id)).toBe(false);

    const startPos = { ...home.entryPoint };
    const citizen = makeCitizen("citizen-1", home.id, { ...startPos });
    citizen.needs.hunger = 0.5;
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, restaurant],
      destinationId: restaurant.id,
      reservations: ledger,
      shortage,
      mealIngredient: "meal",
      mealDurationSeconds: 1,
    });

    // Inert from the start: no walk, no seat, no occupancy, no relief.
    expect(activity.currentPhase).toBe("done");
    expect(ledger.reservedCount(restaurant.id)).toBe(0);

    let time = 0;
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.position).toEqual(startPos);
    expect(citizen.needs.hunger).toBe(0.5);
    expect(tracker.getHistory()).toHaveLength(0);
  });

  it("a customer whose restaurant ran out seeks an alternative and eats there", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const shortage = new ShortageTracker();
    const home = world.buildings[0];
    // Both restaurants sit at building B's location, so the nav graph
    // reaches either; the first is short, the second is stocked.
    const shortRestaurant = makeRestaurant(world, "restaurant-short");
    const stockedRestaurant = makeRestaurant(world, "restaurant-stocked");
    shortage.register(shortRestaurant.id, ["meal"]);
    shortage.register(stockedRestaurant.id, ["meal"]);
    shortage.setStock(stockedRestaurant.id, "meal", 2);

    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });
    citizen.needs.hunger = 0.6;
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, shortRestaurant, stockedRestaurant],
      destinationId: shortRestaurant.id,
      reservations: ledger,
      shortage,
      mealIngredient: "meal",
      alternatives: [shortRestaurant, stockedRestaurant],
      mealDurationSeconds: 1,
    });

    // Adaptation: the citizen re-targets the stocked restaurant before
    // walking, never holding a seat at the short one.
    expect(activity.currentPhase).toBe("walking-to-destination");
    expect(activity.destinationBuilding?.id).toBe("restaurant-stocked");
    expect(ledger.reservedCount(shortRestaurant.id)).toBe(0);
    expect(ledger.isSeated(citizen.id, "restaurant-stocked")).toBe(true);

    driveUntil(activity, "eating", 60);
    expect(activity.currentPhase).toBe("eating");
    expect(shortage.stockOf("restaurant-stocked", "meal")).toBe(1);

    driveUntil(activity, "done", 10);
    expect(citizen.needs.hunger).toBeLessThan(0.6);
    const history = tracker.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0].buildingId).toBe("restaurant-stocked");
    expect(history[0].exitTime).not.toBeNull();
  });

  it("ingredients draining mid-walk re-check on arrival and re-target the alternative", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const shortage = new ShortageTracker();
    const home = world.buildings[0];
    const firstRestaurant = makeRestaurant(world, "restaurant-first");
    const alternative = makeRestaurant(world, "restaurant-alt");
    shortage.register(firstRestaurant.id, ["meal"]);
    shortage.register(alternative.id, ["meal"]);
    shortage.setStock(firstRestaurant.id, "meal", 1);
    shortage.setStock(alternative.id, "meal", 2);

    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });
    citizen.needs.hunger = 0.5;
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, firstRestaurant, alternative],
      destinationId: firstRestaurant.id,
      reservations: ledger,
      shortage,
      mealIngredient: "meal",
      alternatives: [firstRestaurant, alternative],
      mealDurationSeconds: 1,
    });

    // The walk starts: the first restaurant serves at departure time.
    expect(activity.currentPhase).toBe("walking-to-destination");

    // Other customers drain the first restaurant while this citizen walks.
    let time = 0;
    for (let i = 0; i < 10; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(shortage.consume(firstRestaurant.id, "meal")).toBe(true);
    expect(shortage.isServing(firstRestaurant.id)).toBe(false);

    // On arrival the re-check fails: the seat at the drained restaurant
    // is released and the citizen re-targets the stocked alternative.
    // The phase stays "walking-to-destination" through the re-target, so
    // drive until the destination changes or the activity ends.
    let retargeted = false;
    for (let i = 0; i < 600 && !retargeted; i++) {
      activity.update(DT, time);
      time += DT;
      retargeted = activity.destinationBuilding?.id === "restaurant-alt";
    }
    expect(retargeted).toBe(true);
    expect(activity.currentPhase).not.toBe("done");
    expect(ledger.reservedCount(firstRestaurant.id)).toBe(0);
    expect(ledger.isSeated(citizen.id, "restaurant-alt")).toBe(true);

    driveUntil(activity, "eating", 60);
    expect(activity.currentPhase).toBe("eating");
    expect(shortage.stockOf("restaurant-alt", "meal")).toBe(1);

    driveUntil(activity, "done", 10);
    expect(citizen.needs.hunger).toBeLessThan(0.5);
    const history = tracker.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0].buildingId).toBe("restaurant-alt");
  });

  it("a restaurant short on arrival with no alternative ends inert, without an entry record", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const shortage = new ShortageTracker();
    const home = world.buildings[0];
    const restaurant = makeRestaurant(world, "restaurant-b");
    shortage.register(restaurant.id, ["meal"]);
    shortage.setStock(restaurant.id, "meal", 1);

    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });
    citizen.needs.hunger = 0.5;
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, restaurant],
      destinationId: restaurant.id,
      reservations: ledger,
      shortage,
      mealIngredient: "meal",
      mealDurationSeconds: 1,
    });

    // Drain the stock mid-walk; no alternatives are offered.
    let time = 0;
    for (let i = 0; i < 10; i++) {
      activity.update(DT, time);
      time += DT;
    }
    shortage.consume(restaurant.id, "meal");

    // Drive past the arrival: the activity ends inert with no entry.
    for (let i = 0; i < 600; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(activity.currentPhase).toBe("done");
    expect(ledger.reservedCount(restaurant.id)).toBe(0);
    expect(tracker.getHistory()).toHaveLength(0);
    expect(citizen.needs.hunger).toBe(0.5);
  });
});
