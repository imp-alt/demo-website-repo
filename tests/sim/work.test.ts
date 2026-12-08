import { describe, it, expect } from "vitest";
import type { Citizen, Position } from "../../src/core/types/index.js";
import { createWorld } from "../../src/sim/world.js";
import { OccupancyTracker } from "../../src/sim/occupancy.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import {
  workActivity,
  isWorkHour,
  DEFAULT_WORK_SCHEDULE,
  type WorkActivity,
} from "../../src/sim/activities/work/index.js";

const DT = 0.1;

/** Builds a citizen entity directly, so the test controls every field. */
function makeCitizen(
  id: string,
  homeBuildingId: string | null,
  workBuildingId: string | null,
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
    workBuildingId,
  };
}

/**
 * Drives the activity at the given hour until the predicate holds or the
 * time budget runs out. Returns the simulation time of the tick where
 * the predicate first held (or the budget end if it never did).
 */
function driveUntil(
  activity: WorkActivity,
  hour: number,
  predicate: () => boolean,
  maxSeconds: number
): number {
  let time = 0;
  while (time < maxSeconds) {
    activity.update(DT, time, hour);
    if (predicate()) {
      return time;
    }
    time += DT;
  }
  return time;
}

describe("work schedule helpers", () => {
  it("treats the default 09:00–17:00 window as work hours", () => {
    expect(isWorkHour(9)).toBe(true);
    expect(isWorkHour(12)).toBe(true);
    expect(isWorkHour(16.9)).toBe(true);
    expect(isWorkHour(17)).toBe(false);
    expect(isWorkHour(8.9)).toBe(false);
    expect(isWorkHour(22)).toBe(false);
  });

  it("honours a custom schedule", () => {
    const schedule = { startHour: 8, endHour: 12 };
    expect(isWorkHour(8, schedule)).toBe(true);
    expect(isWorkHour(11.9, schedule)).toBe(true);
    expect(isWorkHour(12, schedule)).toBe(false);
    expect(isWorkHour(7, schedule)).toBe(false);
    // The default window's end hour is outside the half-open window.
    expect(isWorkHour(17, DEFAULT_WORK_SCHEDULE)).toBe(false);
  });

  it("supports a window that wraps midnight", () => {
    const schedule = { startHour: 22, endHour: 6 };
    expect(isWorkHour(23, schedule)).toBe(true);
    expect(isWorkHour(2, schedule)).toBe(true);
    expect(isWorkHour(6, schedule)).toBe(false);
    expect(isWorkHour(12, schedule)).toBe(false);
  });

  it("treats an empty window as containing no hours", () => {
    const schedule = { startHour: 9, endHour: 9 };
    expect(isWorkHour(9, schedule)).toBe(false);
    expect(isWorkHour(12, schedule)).toBe(false);
  });

  it("exports tunable defaults", () => {
    expect(DEFAULT_WORK_SCHEDULE.startHour).toBe(9);
    expect(DEFAULT_WORK_SCHEDULE.endHour).toBe(17);
  });
});

describe("work activity (headless)", () => {
  it("runs the full commute-work-return loop", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0]; // Building A, residential.
    const workplace = world.buildings[1]; // Building B, commercial.
    const citizen = makeCitizen(
      "citizen-1",
      home.id,
      workplace.id,
      { ...home.entryPoint } // Start at home, 20 units from work.
    );
    const activity = workActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    expect(activity.currentPhase).toBe("walking-to-work");
    expect(activity.workplaceBuilding).toBe(workplace);

    // Before the work day opens: no movement, no occupancy.
    let time = 0;
    for (let i = 0; i < 50; i++) {
      activity.update(DT, time, 8);
      time += DT;
    }
    expect(citizen.position).toEqual(home.entryPoint);
    expect(tracker.getHistory()).toHaveLength(0);

    // The start hour opens the commute; arrival opens the work day.
    time = driveUntil(
      activity,
      9,
      () => activity.currentPhase === "working",
      120
    );
    expect(activity.isWorking).toBe(true);
    expect(time).toBeGreaterThan(0);
    expect(tracker.isOccupied(citizen.id)).toBe(true);
    expect(tracker.getOccupants(workplace)).toEqual([citizen.id]);

    const record = tracker.getRecord(citizen.id);
    expect(record!.buildingId).toBe(workplace.id);
    expect(record!.entryTime).toBeCloseTo(time, 5);
    expect(record!.exitTime).toBeNull();

    // The citizen stands at the workplace entry point while working.
    const entry = workplace.entryPoint;
    expect(citizen.position.x).toBeCloseTo(entry.x, 5);
    expect(citizen.position.y).toBeCloseTo(entry.y, 5);
    expect(citizen.position.z).toBeCloseTo(entry.z, 5);

    // Still working shortly before the end hour.
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time, 16.9);
      time += DT;
    }
    expect(activity.currentPhase).toBe("working");
    expect(tracker.isOccupied(citizen.id)).toBe(true);

    // The end hour closes the work day: the record ends and the citizen
    // stands at the workplace exit point, starting the walk home.
    const endTime = time;
    activity.update(DT, time, DEFAULT_WORK_SCHEDULE.endHour);
    expect(activity.currentPhase).toBe("returning-home");
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    expect(tracker.getOccupants(workplace)).toEqual([]);
    const closed = tracker.getHistory()[0];
    expect(closed.exitTime).toBeCloseTo(endTime, 5);
    const workExit = workplace.exitPoint;
    expect(citizen.position.x).toBeCloseTo(workExit.x, 5);
    expect(citizen.position.y).toBeCloseTo(workExit.y, 5);
    expect(citizen.position.z).toBeCloseTo(workExit.z, 5);

    // The return walk ends at the home's entry point, with no home
    // occupancy record — the activity ends at the door.
    time = driveUntil(
      activity,
      18,
      () => activity.currentPhase === "arrived-home",
      400
    );
    expect(activity.currentPhase).toBe("arrived-home");
    expect(activity.isTerminal).toBe(true);
    const homeEntry = home.entryPoint;
    expect(citizen.position.x).toBeCloseTo(homeEntry.x, 5);
    expect(citizen.position.y).toBeCloseTo(homeEntry.y, 5);
    expect(citizen.position.z).toBeCloseTo(homeEntry.z, 5);
    expect(tracker.getHistory()).toHaveLength(1);

    // Further updates after arriving are inert.
    const finalPos = { ...citizen.position };
    for (let i = 0; i < 10; i++) {
      activity.update(DT, time + DT * (i + 1), 12);
    }
    expect(citizen.position).toEqual(finalPos);
    expect(tracker.getHistory()).toHaveLength(1);
  });

  it("is inert for a citizen without a workplace", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const startPos = { ...world.buildings[0].entryPoint };
    const citizen = makeCitizen("citizen-1", world.buildings[0].id, null, {
      ...startPos,
    });
    const activity = workActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    expect(activity.workplaceBuilding).toBeNull();
    expect(activity.currentPhase).toBe("idle");
    expect(activity.isTerminal).toBe(true);

    // A whole work day with no workplace: nothing moves, nothing records.
    let time = 0;
    for (let i = 0; i < 300; i++) {
      activity.update(DT, time, 12);
      time += DT;
    }

    expect(activity.currentPhase).toBe("idle");
    expect(citizen.position).toEqual(startPos);
    expect(tracker.getHistory()).toHaveLength(0);
  });

  it("is inert when the workplace id does not resolve to a building", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const citizen = makeCitizen(
      "citizen-1",
      world.buildings[0].id,
      "building-z",
      { ...world.buildings[0].entryPoint }
    );
    const activity = workActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    expect(activity.workplaceBuilding).toBeNull();

    let time = 0;
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time, 12);
      time += DT;
    }

    expect(citizen.position).toEqual(world.buildings[0].entryPoint);
    expect(tracker.getHistory()).toHaveLength(0);
  });

  it("does not move outside work hours", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const startPos = { ...world.buildings[0].entryPoint };
    const citizen = makeCitizen(
      "citizen-1",
      world.buildings[0].id,
      world.buildings[1].id,
      { ...startPos }
    );
    const activity = workActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    // A whole evening: the commute waits, nothing is recorded.
    let time = 0;
    for (let i = 0; i < 300; i++) {
      activity.update(DT, time, 20);
      time += DT;
    }

    expect(activity.currentPhase).toBe("walking-to-work");
    expect(citizen.position).toEqual(startPos);
    expect(tracker.getHistory()).toHaveLength(0);
  });

  it("waits a mid-commute citizen in place until the next work window", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const citizen = makeCitizen(
      "citizen-1",
      world.buildings[0].id,
      world.buildings[1].id,
      { ...world.buildings[0].entryPoint }
    );
    const activity = workActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    // Start walking late in the work day.
    let time = 0;
    for (let i = 0; i < 30; i++) {
      activity.update(DT, time, 16.9);
      time += DT;
    }
    const midCommutePos = { ...citizen.position };
    expect(midCommutePos).not.toEqual(world.buildings[0].entryPoint);

    // The end hour arrives mid-commute: the citizen waits where they stand.
    for (let i = 0; i < 50; i++) {
      activity.update(DT, time, DEFAULT_WORK_SCHEDULE.endHour);
      time += DT;
    }
    expect(citizen.position).toEqual(midCommutePos);
    expect(activity.currentPhase).toBe("walking-to-work");
    expect(tracker.getHistory()).toHaveLength(0);

    // The next work window opens and the commute completes.
    time = driveUntil(
      activity,
      DEFAULT_WORK_SCHEDULE.startHour,
      () => activity.currentPhase === "working",
      200
    );
    expect(activity.isWorking).toBe(true);
    expect(tracker.getOccupants(world.buildings[1])).toEqual([citizen.id]);
  });

  it("runs the loop on a custom schedule", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const workplace = world.buildings[1];
    const citizen = makeCitizen("citizen-1", home.id, workplace.id, {
      ...home.entryPoint,
    });
    const schedule = { startHour: 8, endHour: 12 };
    const activity = workActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
      schedule,
    });

    // Before the custom start: inert.
    let time = 0;
    for (let i = 0; i < 30; i++) {
      activity.update(DT, time, 7.9);
      time += DT;
    }
    expect(citizen.position).toEqual(home.entryPoint);

    // The custom window drives the whole loop.
    time = driveUntil(
      activity,
      8,
      () => activity.currentPhase === "working",
      120
    );
    expect(activity.isWorking).toBe(true);
    for (let i = 0; i < 30; i++) {
      activity.update(DT, time, 11.9);
      time += DT;
    }
    expect(activity.currentPhase).toBe("working");
    activity.update(DT, time, 12);
    expect(activity.currentPhase).toBe("returning-home");

    time = driveUntil(
      activity,
      13,
      () => activity.currentPhase === "arrived-home",
      400
    );
    expect(activity.currentPhase).toBe("arrived-home");
    expect(citizen.position.z).toBeCloseTo(home.entryPoint.z, 5);
  });

  it("ends a citizen without a home at the workplace exit point", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const workplace = world.buildings[1];
    const citizen = makeCitizen("citizen-1", null, workplace.id, {
      ...world.buildings[0].entryPoint,
    });
    const activity = workActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: world.buildings,
    });

    // The commute and work day happen as usual.
    let time = driveUntil(
      activity,
      9,
      () => activity.currentPhase === "working",
      120
    );
    expect(activity.isWorking).toBe(true);

    // The end hour closes the work day; with no home there is no return.
    activity.update(DT, time, DEFAULT_WORK_SCHEDULE.endHour);
    expect(activity.currentPhase).toBe("idle");
    expect(activity.isTerminal).toBe(true);
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    const workExit = workplace.exitPoint;
    expect(citizen.position.x).toBeCloseTo(workExit.x, 5);
    expect(citizen.position.y).toBeCloseTo(workExit.y, 5);
    expect(citizen.position.z).toBeCloseTo(workExit.z, 5);

    // Further updates are inert.
    const finalPos = { ...citizen.position };
    for (let i = 0; i < 10; i++) {
      activity.update(DT, time + DT * (i + 1), 9);
    }
    expect(citizen.position).toEqual(finalPos);
    expect(tracker.getHistory()).toHaveLength(1);
  });

  it("runs deterministically: identical inputs produce identical results", () => {
    const run = () => {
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

      let time = driveUntil(
        activity,
        9,
        () => activity.currentPhase === "working",
        120
      );
      for (let i = 0; i < 100; i++) {
        activity.update(DT, time, 16.9);
        time += DT;
      }
      activity.update(DT, time, DEFAULT_WORK_SCHEDULE.endHour);
      time = driveUntil(
        activity,
        18,
        () => activity.currentPhase === "arrived-home",
        400
      );

      return {
        phase: activity.currentPhase,
        position: { ...citizen.position },
        history: tracker.getHistory().map((record) => ({ ...record })),
      };
    };

    expect(run()).toEqual(run());
  });
});
