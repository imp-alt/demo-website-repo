import { describe, it, expect } from "vitest";
import type { Citizen, Position } from "../../src/core/types/index.js";
import { createWorld } from "../../src/sim/world.js";
import { OccupancyTracker } from "../../src/sim/occupancy.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import {
  sleepActivity,
  normalizeHour,
  isNightHour,
  isMorningHour,
  DEFAULT_SLEEP_SCHEDULE,
  DEFAULT_ENERGY_RECOVERY_RATE,
  type SleepActivity,
} from "../../src/sim/activities/sleep/index.js";

const DT = 0.1;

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
    needs: {
      hunger: 0,
      thirst: 0,
      energy: 0,
      hygiene: 0,
      comfort: 0,
      social: 0,
      leisure: 0,
    },
    money: { amount: 0, currency: "USD" },
    currentActivity: null,
    homeBuildingId,
    workBuildingId: null,
  };
}

/**
 * Drives the activity at the given hour until it reaches "sleeping" or
 * the time budget runs out. Returns the simulation time of the tick
 * where sleeping began (or the budget end if it never did).
 */
function driveUntilSleeping(
  activity: SleepActivity,
  hour: number,
  maxSeconds: number
): number {
  let time = 0;
  while (time < maxSeconds) {
    activity.update(DT, time, hour);
    if (activity.currentPhase === "sleeping") {
      return time;
    }
    time += DT;
  }
  return time;
}

describe("sleep schedule helpers", () => {
  it("normalises any hour into [0, 24)", () => {
    expect(normalizeHour(0)).toBe(0);
    expect(normalizeHour(23.5)).toBeCloseTo(23.5, 10);
    expect(normalizeHour(24)).toBe(0);
    expect(normalizeHour(25)).toBeCloseTo(1, 10);
    expect(normalizeHour(-1)).toBeCloseTo(23, 10);
  });

  it("treats the default 22:00–06:00 window as night, wrapping midnight", () => {
    expect(isNightHour(22)).toBe(true);
    expect(isNightHour(23)).toBe(true);
    expect(isNightHour(0)).toBe(true);
    expect(isNightHour(5.9)).toBe(true);
    expect(isNightHour(6)).toBe(false);
    expect(isNightHour(12)).toBe(false);
    expect(isNightHour(21.9)).toBe(false);
  });

  it("treats everything outside the night window as morning", () => {
    expect(isMorningHour(6)).toBe(true);
    expect(isMorningHour(12)).toBe(true);
    expect(isMorningHour(21.9)).toBe(true);
    expect(isMorningHour(22)).toBe(false);
    expect(isMorningHour(2)).toBe(false);
  });

  it("honours a custom schedule", () => {
    const schedule = { nightStartHour: 23, wakeHour: 5 };
    expect(isNightHour(23.5, schedule)).toBe(true);
    expect(isNightHour(4, schedule)).toBe(true);
    expect(isNightHour(5, schedule)).toBe(false);
    expect(isMorningHour(5, schedule)).toBe(true);
    expect(isMorningHour(22, schedule)).toBe(true);
    expect(isMorningHour(23.5, schedule)).toBe(false);
  });

  it("exports tunable defaults", () => {
    expect(DEFAULT_SLEEP_SCHEDULE.nightStartHour).toBe(22);
    expect(DEFAULT_SLEEP_SCHEDULE.wakeHour).toBe(6);
    expect(DEFAULT_ENERGY_RECOVERY_RATE).toBeGreaterThan(0);
  });
});

describe("sleep activity (headless)", () => {
  it("walks the citizen home at night and opens an occupancy record there", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0]; // Building A, residential.
    const citizen = makeCitizen(
      "citizen-1",
      home.id,
      { ...world.buildings[1].entryPoint } // Start 20 units away.
    );
    const activity = sleepActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    expect(activity.currentPhase).toBe("walking-to-home");
    expect(activity.homeBuilding).toBe(home);

    const entryTime = driveUntilSleeping(activity, 23, 60);

    expect(activity.currentPhase).toBe("sleeping");
    expect(entryTime).toBeGreaterThan(0);
    expect(tracker.isOccupied(citizen.id)).toBe(true);
    expect(tracker.getOccupants(home)).toEqual([citizen.id]);

    const record = tracker.getRecord(citizen.id);
    expect(record!.buildingId).toBe(home.id);
    expect(record!.entryTime).toBeCloseTo(entryTime, 5);
    expect(record!.exitTime).toBeNull();

    // The citizen stands at the entry point, not somewhere on the way.
    const entry = home.entryPoint;
    expect(citizen.position.x).toBeCloseTo(entry.x, 5);
    expect(citizen.position.y).toBeCloseTo(entry.y, 5);
    expect(citizen.position.z).toBeCloseTo(entry.z, 5);
  });

  it("does nothing during the day", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const startPos = { ...world.buildings[1].entryPoint };
    const citizen = makeCitizen("citizen-1", home.id, { ...startPos });
    const activity = sleepActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    // A whole day at noon: no movement, no occupancy, still on the way.
    let time = 0;
    for (let i = 0; i < 300; i++) {
      activity.update(DT, time, 12);
      time += DT;
    }

    expect(activity.currentPhase).toBe("walking-to-home");
    expect(citizen.position).toEqual(startPos);
    expect(tracker.getHistory()).toHaveLength(0);
    expect(tracker.isOccupied(citizen.id)).toBe(false);
  });

  it("restores the energy need while sleeping and never below zero", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const citizen = makeCitizen("citizen-1", home.id, {
      ...world.buildings[1].entryPoint,
    });
    citizen.needs.energy = 0.5;
    const recoveryRate = 0.1; // need units per simulated second.
    const activity = sleepActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
      energyRecoveryRate: recoveryRate,
    });

    driveUntilSleeping(activity, 23, 60);
    expect(activity.isSleeping).toBe(true);
    expect(citizen.needs.energy).toBe(0.5); // Walking does not restore.

    // Ten ticks of sleep at the configured rate.
    let time = 60;
    for (let i = 0; i < 10; i++) {
      activity.update(DT, time, 23);
      time += DT;
    }
    expect(citizen.needs.energy).toBeCloseTo(0.5 - recoveryRate * 1, 10);

    // Sleeping long enough drives the need to exactly zero, no further.
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time, 23);
      time += DT;
    }
    expect(citizen.needs.energy).toBe(0);
  });

  it("wakes the citizen at the home's exit point in the morning", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const citizen = makeCitizen("citizen-1", home.id, {
      ...world.buildings[1].entryPoint,
    });
    const activity = sleepActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    let time = driveUntilSleeping(activity, 23, 60);

    // Still night one minute before the wake hour: no waking.
    activity.update(DT, time, 5.9);
    expect(activity.currentPhase).toBe("sleeping");
    expect(tracker.isOccupied(citizen.id)).toBe(true);
    time += DT;

    // The wake hour arrives: the citizen exits and the record closes.
    activity.update(DT, time, DEFAULT_SLEEP_SCHEDULE.wakeHour);
    expect(activity.currentPhase).toBe("awake");
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    expect(tracker.getOccupants(home)).toEqual([]);

    const closed = tracker.getHistory()[0];
    expect(closed.exitTime).toBeCloseTo(time, 5);

    const exit = home.exitPoint;
    expect(citizen.position.x).toBeCloseTo(exit.x, 5);
    expect(citizen.position.y).toBeCloseTo(exit.y, 5);
    expect(citizen.position.z).toBeCloseTo(exit.z, 5);

    // Further updates after waking are inert.
    const awakePos = { ...citizen.position };
    for (let i = 0; i < 10; i++) {
      activity.update(DT, time + DT * (i + 1), 12);
    }
    expect(citizen.position).toEqual(awakePos);
    expect(tracker.getHistory()).toHaveLength(1);
  });

  it("runs a full night-to-morning cycle end to end", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const citizen = makeCitizen("citizen-1", home.id, {
      ...world.buildings[1].entryPoint,
    });
    citizen.needs.energy = 0.8;
    const activity = sleepActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    // Night: walk home and fall asleep.
    let time = driveUntilSleeping(activity, 22.5, 60);
    expect(activity.isSleeping).toBe(true);

    // Sleep through the night; energy restores toward zero.
    for (let i = 0; i < 700; i++) {
      activity.update(DT, time, 2);
      time += DT;
    }
    expect(citizen.needs.energy).toBe(0);

    // Morning: wake at the exit point with the occupancy record closed.
    activity.update(DT, time, 6);
    expect(activity.currentPhase).toBe("awake");
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    const record = tracker.getHistory()[0];
    expect(record.buildingId).toBe(home.id);
    expect(record.exitTime).not.toBeNull();
    expect(citizen.position.z).toBeCloseTo(home.exitPoint.z, 5);
  });

  it("is inert for a citizen without a home", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const startPos = { ...world.buildings[1].entryPoint };
    const citizen = makeCitizen("citizen-1", null, { ...startPos });
    const activity = sleepActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    expect(activity.homeBuilding).toBeNull();

    // A whole night with no home: nothing moves, nothing is occupied.
    let time = 0;
    for (let i = 0; i < 300; i++) {
      activity.update(DT, time, 23);
      time += DT;
    }

    expect(activity.currentPhase).toBe("awake");
    expect(citizen.position).toEqual(startPos);
    expect(citizen.needs.energy).toBe(0);
    expect(tracker.getHistory()).toHaveLength(0);
  });

  it("is inert when the home id does not resolve to a residential building", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const commercial = world.buildings[1];
    const citizen = makeCitizen("citizen-1", commercial.id, {
      ...world.buildings[0].entryPoint,
    });
    const activity = sleepActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    expect(activity.homeBuilding).toBeNull();

    let time = 0;
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time, 23);
      time += DT;
    }

    expect(citizen.position).toEqual(world.buildings[0].entryPoint);
    expect(tracker.getHistory()).toHaveLength(0);
  });

  it("runs deterministically: identical inputs produce identical results", () => {
    const run = () => {
      clearPathCache();
      const world = createWorld();
      const tracker = new OccupancyTracker();
      const home = world.buildings[0];
      const citizen = makeCitizen("citizen-1", home.id, {
        ...world.buildings[1].entryPoint,
      });
      citizen.needs.energy = 0.8;
      const activity = sleepActivity(citizen, {
        navGraph: world.navGraph,
        tracker,
        buildings: world.buildings,
      });

      let time = driveUntilSleeping(activity, 22.5, 60);
      for (let i = 0; i < 700; i++) {
        activity.update(DT, time, 2);
        time += DT;
      }
      activity.update(DT, time, 6);

      return {
        phase: activity.currentPhase,
        position: { ...citizen.position },
        energy: citizen.needs.energy,
        history: tracker.getHistory().map((record) => ({ ...record })),
      };
    };

    expect(run()).toEqual(run());
  });
});
