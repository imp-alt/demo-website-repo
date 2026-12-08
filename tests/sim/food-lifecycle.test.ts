import { describe, it, expect, beforeEach } from "vitest";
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
import type { NeedConfig, NeedKey } from "../../src/sim/needs/types.js";
import {
  DEFAULT_NEED_CONFIG,
  accumulateNeeds,
} from "../../src/sim/needs/index.js";
import {
  eatActivity,
  HomePantry,
  ReservationLedger,
  type EatPhase,
} from "../../src/sim/activities/eat/index.js";

const DT = 0.1;

/** Hunger urgency at which the citizen is considered hungry enough to eat. */
const HUNGRY_THRESHOLD = 0.9;

/** Relief rate (need units per simulated second) used by the lifecycle runs. */
const RELIEF_RATE = 0.05;

/** Meal length in simulated seconds; long enough to drive hunger to zero. */
const MEAL_SECONDS = 30;

/**
 * Hunger-only dynamics derived from DEFAULT_NEED_CONFIG: only hunger
 * rises. With the default rates thirst would reach full urgency before
 * hunger reaches the decision threshold, and the decision module would
 * legitimately pick "drink" instead of "eat" — the lifecycle test needs
 * hunger to be the dominant need.
 */
const HUNGER_ONLY_CONFIG: NeedConfig = Object.fromEntries(
  Object.entries(DEFAULT_NEED_CONFIG).map(([key, dynamics]) => [
    key,
    key === "hunger" ? dynamics : { ...dynamics, rate: 0 },
  ])
) as NeedConfig;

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
    money: { amount: 10, currency: "USD" },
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

/**
 * Advances the needs in place with accumulateNeeds until hunger reaches
 * the decision threshold, with a bounded iteration budget so a
 * misconfigured rate fails with an assertion instead of hanging.
 */
function raiseHunger(needs: Record<string, number>): Record<string, number> {
  let current = needs as Record<NeedKey, number>;
  for (let i = 0; i < 20000 && current.hunger < HUNGRY_THRESHOLD; i++) {
    const next = accumulateNeeds(current, DT, HUNGER_ONLY_CONFIG);
    Object.assign(needs, next);
    current = next;
  }
  expect(current.hunger).toBeGreaterThanOrEqual(HUNGRY_THRESHOLD);
  return needs;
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

/** Plain-data snapshot of everything the lifecycle test observes. */
interface LifecycleSnapshot {
  position: Position;
  needs: Record<string, number>;
  pantryStock: number;
  reservedCount: number;
  occupiedCount: number;
  occupancyHistory: {
    citizenId: string;
    buildingId: string;
    entryTime: number;
    exitTime: number | null;
  }[];
}

function snapshot(
  citizen: Citizen,
  pantry: HomePantry,
  ledger: ReservationLedger,
  tracker: OccupancyTracker,
  restaurantId: string
): LifecycleSnapshot {
  return {
    position: { ...citizen.position },
    needs: { ...citizen.needs },
    pantryStock: pantry.foodUnits(citizen.id),
    reservedCount: ledger.reservedCount(restaurantId),
    occupiedCount: ledger.occupiedCount(restaurantId),
    occupancyHistory: tracker.getHistory().map((record) => ({
      citizenId: record.citizenId,
      buildingId: record.buildingId,
      entryTime: record.entryTime,
      exitTime: record.exitTime,
    })),
  };
}

describe("food-consumption lifecycle (headless, deterministic)", () => {
  beforeEach(() => {
    clearPathCache();
  });

  it("home path: hunger accumulates, the citizen walks home, eats one pantry unit, and hunger is relieved", () => {
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const pantry = new HomePantry();
    pantry.setStock("citizen-1", 3);
    const home = world.buildings[0];

    // The citizen starts away from home (at building B's entry) so the
    // lifecycle includes an actual walk to the destination.
    const startPos = { ...world.buildings[1].entryPoint };
    const citizen = makeCitizen("citizen-1", home.id, { ...startPos });

    // Phase 1: the citizen becomes hungry.
    raiseHunger(citizen.needs);

    // Phase 2: the citizen decides to eat, heading home.
    const ctx: DecisionContext = {
      needs: citizen.needs,
      personality: null,
      homeBuildingId: home.id,
      workBuildingId: null,
      money: citizen.money.amount,
      candidates: [{ id: home.id, type: home.type }],
      seed: 42,
      decisionIndex: 0,
    };
    const decision = decideActivity(ctx);
    expect(decision.activityId).toBe("eat");
    expect(decision.destinationBuildingId).toBe(home.id);

    // Phase 3: walk, eat, and leave.
    let minHunger = citizen.needs.hunger;
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home],
      destinationId: decision.destinationBuildingId,
      pantry,
      reservations: ledger,
      hungerReliefRate: RELIEF_RATE,
      mealDurationSeconds: MEAL_SECONDS,
    });
    expect(activity.isHomeMeal).toBe(true);

    // The activity starts walking immediately; nothing is consumed yet.
    expect(activity.currentPhase).toBe("walking-to-destination");
    expect(pantry.foodUnits(citizen.id)).toBe(3);
    expect(tracker.isOccupied(citizen.id)).toBe(false);

    // Walking relieves nothing: step until the meal starts.
    const hungerBeforeWalk = citizen.needs.hunger;
    let time = 0;
    while (activity.currentPhase === "walking-to-destination" && time < 60) {
      activity.update(DT, time);
      time += DT;
    }
    expect(activity.currentPhase).toBe("eating");
    expect(time).toBeLessThan(60); // The walk completed within budget.
    expect(citizen.position).toEqual(home.entryPoint);
    expect(citizen.needs.hunger).toBe(hungerBeforeWalk); // Walking does not relieve.
    // Exactly one pantry unit was consumed, at meal start — not zero, not two.
    expect(pantry.foodUnits(citizen.id)).toBe(2);
    expect(tracker.isOccupied(citizen.id)).toBe(true);

    time = driveUntil(activity, "done", 120, time);
    expect(activity.currentPhase).toBe("done");

    // Hunger dropped strictly while eating and never below zero; the whole
    // relief budget exceeds the accumulated urgency, so it ends at exactly 0.
    minHunger = Math.min(minHunger, citizen.needs.hunger);
    expect(minHunger).toBeGreaterThanOrEqual(0);
    expect(citizen.needs.hunger).toBeLessThan(hungerBeforeWalk);
    expect(citizen.needs.hunger).toBe(0);

    // The citizen left the building and stands at its exit point.
    expect(citizen.position).toEqual(home.exitPoint);
    expect(tracker.isOccupied(citizen.id)).toBe(false);

    // No duplicated or leaked resources: exactly one occupancy record with
    // both ends closed, one pantry unit consumed, no seat held.
    const history = tracker.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0].citizenId).toBe(citizen.id);
    expect(history[0].buildingId).toBe(home.id);
    expect(history[0].entryTime).not.toBeNull();
    expect(history[0].exitTime).not.toBeNull();
    expect(ledger.reservedCount(home.id)).toBe(0);
    expect(ledger.occupiedCount(home.id)).toBe(0);

    // Ticks past "done" change nothing: no double consumption, no extra
    // occupancy records.
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(pantry.foodUnits(citizen.id)).toBe(2);
    expect(tracker.getHistory()).toHaveLength(1);
    expect(citizen.position).toEqual(home.exitPoint);
  });

  it("restaurant path: a seat is reserved once, consumed at meal start, released on exit, and hunger is relieved", () => {
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const ledger = new ReservationLedger();
    const pantry = new HomePantry(); // No stock: only the seat can feed.
    const home = world.buildings[0];
    const restaurant = makeRestaurant(world);

    const citizen = makeCitizen("citizen-1", home.id, {
      ...world.buildings[0].entryPoint,
    });

    // Phase 1: the citizen becomes hungry.
    raiseHunger(citizen.needs);

    // Phase 2: the citizen decides to eat at the restaurant.
    const ctx: DecisionContext = {
      needs: citizen.needs,
      personality: null,
      homeBuildingId: home.id,
      workBuildingId: null,
      money: citizen.money.amount,
      candidates: [{ id: restaurant.id, type: restaurant.type }],
      seed: 42,
      decisionIndex: 0,
    };
    const decision = decideActivity(ctx);
    expect(decision.activityId).toBe("eat");
    expect(decision.destinationBuildingId).toBe(restaurant.id);

    // Phase 3: walk, dine on the reserved seat, and leave.
    const activity = eatActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, restaurant],
      destinationId: decision.destinationBuildingId,
      pantry,
      reservations: ledger,
      hungerReliefRate: RELIEF_RATE,
      mealDurationSeconds: MEAL_SECONDS,
    });
    expect(activity.isRestaurantMeal).toBe(true);

    // The seat is booked before the citizen starts walking — exactly once.
    expect(ledger.reservedCount(restaurant.id)).toBe(1);
    expect(ledger.isSeated(citizen.id, restaurant.id)).toBe(true);

    let time = driveUntil(activity, "eating", 60);
    expect(time).toBeLessThan(60); // The walk completed within budget.
    expect(citizen.position).toEqual(restaurant.entryPoint);

    // Dining consumed the reservation: the seat is occupied, not reserved.
    expect(ledger.reservedCount(restaurant.id)).toBe(0);
    expect(ledger.occupiedCount(restaurant.id)).toBe(1);
    expect(tracker.isOccupied(citizen.id)).toBe(true);

    time = driveUntil(activity, "done", 120, time);
    expect(activity.currentPhase).toBe("done");

    // Hunger was relieved to zero, never below.
    expect(citizen.needs.hunger).toBe(0);
    expect(citizen.position).toEqual(restaurant.exitPoint);
    expect(tracker.isOccupied(citizen.id)).toBe(false);

    // Leaving released the seat: no reserved or occupied seat remains.
    expect(ledger.reservedCount(restaurant.id)).toBe(0);
    expect(ledger.occupiedCount(restaurant.id)).toBe(0);
    expect(ledger.isSeated(citizen.id, restaurant.id)).toBe(false);

    // Exactly one occupancy record, closed at both ends; the pantry was
    // never touched on the restaurant path.
    const history = tracker.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0].buildingId).toBe(restaurant.id);
    expect(history[0].entryTime).not.toBeNull();
    expect(history[0].exitTime).not.toBeNull();
    expect(pantry.foodUnits(citizen.id)).toBe(0);
  });

  it("two independent runs of the full lifecycle produce identical end states", () => {
    function runLifecycle(): LifecycleSnapshot {
      clearPathCache();
      const world = createWorld();
      const tracker = new OccupancyTracker();
      const ledger = new ReservationLedger();
      const pantry = new HomePantry();
      pantry.setStock("citizen-1", 3);
      const home = world.buildings[0];
      const restaurant = makeRestaurant(world);

      const citizen = makeCitizen("citizen-1", home.id, {
        ...world.buildings[1].entryPoint,
      });
      raiseHunger(citizen.needs);

      const ctx: DecisionContext = {
        needs: citizen.needs,
        personality: null,
        homeBuildingId: home.id,
        workBuildingId: null,
        money: citizen.money.amount,
        candidates: [{ id: home.id, type: home.type }],
        seed: 42,
        decisionIndex: 0,
      };
      const decision = decideActivity(ctx);
      expect(decision.activityId).toBe("eat");

      const activity = eatActivity(citizen, {
        navGraph: world.navGraph,
        tracker,
        buildings: [home, restaurant],
        destinationId: decision.destinationBuildingId,
        pantry,
        reservations: ledger,
        hungerReliefRate: RELIEF_RATE,
        mealDurationSeconds: MEAL_SECONDS,
      });

      let time = driveUntil(activity, "eating", 60);
      expect(time).toBeLessThan(60);
      time = driveUntil(activity, "done", 120, time);
      expect(activity.currentPhase).toBe("done");

      return snapshot(citizen, pantry, ledger, tracker, restaurant.id);
    }

    const first = runLifecycle();
    const second = runLifecycle();
    expect(second).toStrictEqual(first);
    // The snapshot itself is meaningful: the meal happened and closed.
    expect(first.pantryStock).toBe(2);
    expect(first.needs.hunger).toBe(0);
    expect(first.occupancyHistory).toHaveLength(1);
    expect(first.occupancyHistory[0].exitTime).not.toBeNull();
  });
});
