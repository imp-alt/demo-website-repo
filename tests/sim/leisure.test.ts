import { describe, it, expect } from "vitest";
import type {
  Building,
  Citizen,
  Position,
} from "../../src/core/types/index.js";
import { createWorld } from "../../src/sim/world.js";
import { OccupancyTracker } from "../../src/sim/occupancy.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import type { CitizenPersonality } from "../../src/sim/citizen-types.js";
import type { NeedKey } from "../../src/sim/needs/types.js";
import {
  leisureActivity,
  chooseLeisureKind,
  chooseParkDestination,
  scoreParkAppeal,
  attractivenessFromCapacity,
  parkCandidatesFromBuildings,
  type LeisureKind,
  type LeisurePhase,
  type ParkCandidate,
} from "../../src/sim/activities/leisure/index.js";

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
  position: Position,
  needs: Partial<Record<NeedKey, number>> = {}
): Citizen {
  return {
    id,
    name: "Test Citizen",
    position,
    needs: { ...ZERO_NEEDS, ...needs },
    money: { amount: 0, currency: "USD" },
    currentActivity: null,
    homeBuildingId,
    workBuildingId: null,
  };
}

/**
 * A park at building B's location (so the reference-slice nav graph
 * reaches it) with a non-zero visitor capacity: the M1.15 recreational
 * facility shape is a civic building with capacity, and capacity 0 is
 * not a park at all.
 */
function makePark(
  world: ReturnType<typeof createWorld>,
  id = "park-b",
  capacity = 80
): Building {
  const b = world.buildings[1];
  return {
    id,
    type: "civic",
    position: { ...b.position },
    entryPoint: { ...b.entryPoint },
    exitPoint: { ...b.exitPoint },
    capacity,
    occupants: [],
  };
}

/** Drives the activity until it reaches the given phase or the budget ends. */
function driveUntil(
  activity: {
    update(dt: number, time: number): void;
    currentPhase: LeisurePhase;
  },
  phase: LeisurePhase,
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

describe("leisure variety by personality", () => {
  const SOCIAL: readonly LeisureKind[] = ["socialize", "visit-friend"];
  const OUTDOOR: readonly LeisureKind[] = ["walk", "park"];

  it("a cohort with differing personalities picks 2+ distinct leisure kinds", () => {
    const cohort: Array<{
      personality: CitizenPersonality | null;
      needs: Partial<Record<NeedKey, number>>;
      seed: number;
    }> = [
      {
        // Sociable: craves company.
        personality: {
          sociability: 0.9,
          adventurousness: 0.2,
          industriousness: 0.3,
        },
        needs: { social: 0.6 },
        seed: 1,
      },
      {
        // Adventurous: drawn to parks and walks.
        personality: {
          sociability: 0.1,
          adventurousness: 0.9,
          industriousness: 0.2,
        },
        needs: { leisure: 0.7 },
        seed: 2,
      },
      {
        // Tired: rests regardless of personality.
        personality: {
          sociability: 0.5,
          adventurousness: 0.5,
          industriousness: 0.5,
        },
        needs: { energy: 0.9 },
        seed: 3,
      },
      {
        // Plain citizen with an urgent leisure need.
        personality: null,
        needs: { leisure: 0.8 },
        seed: 4,
      },
    ];

    const kinds = new Set<LeisureKind>();
    for (const member of cohort) {
      kinds.add(chooseLeisureKind({ ...member }));
    }
    expect(kinds.size).toBeGreaterThanOrEqual(2);
  });

  it("high- and low-sociability citizens choose different kinds", () => {
    const socializer = chooseLeisureKind({
      personality: {
        sociability: 0.9,
        adventurousness: 0.1,
        industriousness: 0.2,
      },
      needs: { social: 0.6 },
      seed: 7,
    });
    const loner = chooseLeisureKind({
      personality: {
        sociability: 0.1,
        adventurousness: 0.9,
        industriousness: 0.2,
      },
      needs: { social: 0.6 },
      seed: 7,
    });

    expect(SOCIAL).toContain(socializer);
    expect(OUTDOOR).toContain(loner);
    expect(socializer).not.toBe(loner);
  });

  it("personality biases hold across a seeded cohort", () => {
    for (let seed = 0; seed < 12; seed++) {
      const socializer = chooseLeisureKind({
        personality: {
          sociability: 0.9,
          adventurousness: 0.1,
          industriousness: 0.2,
        },
        needs: { social: 0.6 },
        seed,
      });
      expect(SOCIAL).toContain(socializer);

      const outdoorsy = chooseLeisureKind({
        personality: {
          sociability: 0.1,
          adventurousness: 0.9,
          industriousness: 0.2,
        },
        needs: { leisure: 0.7 },
        seed,
      });
      expect(OUTDOOR).toContain(outdoorsy);

      const tired = chooseLeisureKind({
        personality: {
          sociability: 0.5,
          adventurousness: 0.5,
          industriousness: 0.5,
        },
        needs: { energy: 0.9 },
        seed,
      });
      expect(tired).toBe("rest");
    }
  });

  it("the same input always yields the same kind (deterministic)", () => {
    const input = {
      personality: {
        sociability: 0.6,
        adventurousness: 0.4,
        industriousness: 0.5,
      },
      needs: { leisure: 0.5 },
      seed: 11,
      decisionIndex: 2,
    };
    expect(chooseLeisureKind(input)).toBe(chooseLeisureKind(input));
  });
});

describe("park popularity by proximity and attractiveness", () => {
  const FROM: Position = { x: 0, y: 0, z: 0 };

  it("an equal-appeal near park beats a far one for every citizen", () => {
    const parks: ParkCandidate[] = [
      { id: "far", position: { x: 0, y: 0, z: 60 }, attractiveness: 0.5 },
      { id: "near", position: { x: 0, y: 0, z: 5 }, attractiveness: 0.5 },
    ];
    for (let seed = 0; seed < 20; seed++) {
      expect(chooseParkDestination(parks, FROM, { seed })).toBe("near");
    }
  });

  it("at equal distance, the more attractive park wins", () => {
    const parks: ParkCandidate[] = [
      { id: "dull", position: { x: 0, y: 0, z: 30 }, attractiveness: 0.2 },
      { id: "lively", position: { x: 0, y: 0, z: 30 }, attractiveness: 0.8 },
    ];
    for (let seed = 0; seed < 20; seed++) {
      expect(chooseParkDestination(parks, FROM, { seed })).toBe("lively");
    }
  });

  it("close-scoring parks split the crowd, with the better park more popular", () => {
    // Base scores are within the jitter spread, so different seeds pick
    // different parks — but the nearer park still draws more of the crowd.
    const parks: ParkCandidate[] = [
      { id: "near", position: { x: 0, y: 0, z: 5 }, attractiveness: 0.6 },
      { id: "far", position: { x: 0, y: 0, z: 30 }, attractiveness: 0.7 },
    ];
    let nearCount = 0;
    let farCount = 0;
    for (let seed = 0; seed < 50; seed++) {
      if (chooseParkDestination(parks, FROM, { seed }) === "near") {
        nearCount++;
      } else {
        farCount++;
      }
    }
    expect(farCount).toBeGreaterThanOrEqual(1);
    expect(nearCount).toBeGreaterThan(farCount);
  });

  it("attractiveness derives from capacity and candidacy filters the park shape", () => {
    expect(attractivenessFromCapacity(0)).toBe(0);
    expect(attractivenessFromCapacity(50)).toBeCloseTo(0.5, 10);
    expect(attractivenessFromCapacity(200)).toBe(1);

    const candidates = parkCandidatesFromBuildings([
      { id: "park", type: "civic", capacity: 80, position: FROM } as Building,
      {
        id: "office",
        type: "commercial",
        capacity: 80,
        position: FROM,
      } as Building,
      {
        id: "empty-hall",
        type: "civic",
        capacity: 0,
        position: FROM,
      } as Building,
    ]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].id).toBe("park");
    expect(candidates[0].attractiveness).toBeCloseTo(0.8, 10);
  });

  it("scoring weighs proximity and attractiveness, and weights rebalance them", () => {
    const near: ParkCandidate = {
      id: "near",
      position: { x: 0, y: 0, z: 5 },
      attractiveness: 0.1,
    };
    const far: ParkCandidate = {
      id: "far",
      position: { x: 0, y: 0, z: 60 },
      attractiveness: 0.9,
    };
    // With default weights the attractiveness gap dominates: the far,
    // lively park outscores the near, dull one.
    expect(scoreParkAppeal(far, FROM)).toBeGreaterThan(
      scoreParkAppeal(near, FROM)
    );
    // With proximity weighted heavily, the near park wins.
    const weights = { proximity: 10, attractiveness: 1 };
    expect(scoreParkAppeal(near, FROM, { weights })).toBeGreaterThan(
      scoreParkAppeal(far, FROM, { weights })
    );
  });

  it("no candidates means no destination", () => {
    expect(chooseParkDestination([], FROM)).toBeNull();
  });
});

describe("leisure activity (headless)", () => {
  it("a park visit walks, occupies, relieves the leisure need, and exits", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const park = makePark(world);
    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });
    citizen.needs.leisure = 0.5;
    const activity = leisureActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, park],
      destinationId: park.id,
      kind: "park",
      durationSeconds: 1,
      reliefRate: 0.1,
    });

    expect(activity.currentPhase).toBe("walking-to-destination");
    expect(activity.currentKind).toBe("park");

    const arrivalTime = driveUntil(activity, "enjoying", 60);
    expect(activity.currentPhase).toBe("enjoying");
    expect(tracker.isOccupied(citizen.id)).toBe(true);
    expect(tracker.occupancyCount(park)).toBe(1);
    // Walking does not relieve: the need is unchanged on arrival.
    expect(citizen.needs.leisure).toBeCloseTo(0.5, 10);

    // One second of enjoyment at 0.1/s relieves 0.1.
    let time = arrivalTime + DT;
    for (let i = 0; i < 10; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.needs.leisure).toBeCloseTo(0.4, 5);

    driveUntil(activity, "done", 10, time);
    expect(activity.currentPhase).toBe("done");
    expect(tracker.isOccupied(citizen.id)).toBe(false);
    expect(citizen.position).toEqual(park.exitPoint);
    const record = tracker.getHistory()[0];
    expect(record.buildingId).toBe(park.id);
    expect(record.exitTime).not.toBeNull();
  });

  it("rest relieves comfort and energy, clamped at zero", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const citizen = makeCitizen("citizen-1", home.id, {
      ...world.buildings[1].entryPoint,
    });
    citizen.needs.comfort = 0.4;
    citizen.needs.energy = 0.6;
    const activity = leisureActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home],
      destinationId: home.id,
      kind: "rest",
      durationSeconds: 30,
      reliefRate: 0.1,
    });

    driveUntil(activity, "enjoying", 60);
    expect(citizen.needs.comfort).toBeCloseTo(0.4, 10);
    expect(citizen.needs.energy).toBeCloseTo(0.6, 10);

    // One second of rest at 0.1/s.
    let time = 60;
    for (let i = 0; i < 10; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.needs.comfort).toBeCloseTo(0.3, 5);
    expect(citizen.needs.energy).toBeCloseTo(0.5, 5);

    // Resting past full relief drives both needs to exactly zero.
    for (let i = 0; i < 200; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.needs.comfort).toBe(0);
    expect(citizen.needs.energy).toBe(0);
  });

  it("socializing relieves the social need", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const civic = makePark(world, "civic-hall", 40);
    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });
    citizen.needs.social = 0.7;
    const activity = leisureActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, civic],
      destinationId: civic.id,
      kind: "socialize",
      durationSeconds: 30,
      reliefRate: 0.1,
    });

    driveUntil(activity, "enjoying", 60);
    let time = 60;
    for (let i = 0; i < 10; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.needs.social).toBeCloseTo(0.6, 5);
    // Rest needs are untouched by socializing.
    expect(citizen.needs.energy).toBe(0);
    expect(citizen.needs.leisure).toBe(0);
  });

  it("the kind derives from personality when none is given", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const civic = makePark(world, "civic-hall", 40);
    const citizen = makeCitizen("citizen-1", home.id, {
      ...home.entryPoint,
    });
    const personality: CitizenPersonality = {
      sociability: 0.9,
      adventurousness: 0.1,
      industriousness: 0.2,
    };
    const activity = leisureActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home, civic],
      destinationId: civic.id,
      personality,
      seed: 5,
    });
    expect(["socialize", "visit-friend"]).toContain(activity.currentKind);
  });
});

describe("leisure activity failure paths", () => {
  it("no destination leaves the activity inert", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const startPos = { ...home.entryPoint };
    const citizen = makeCitizen("citizen-1", home.id, { ...startPos });
    citizen.needs.leisure = 0.5;
    const activity = leisureActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home],
      destinationId: null,
      kind: "park",
    });

    expect(activity.currentPhase).toBe("done");
    expect(activity.destinationBuilding).toBeNull();

    let time = 0;
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.position).toEqual(startPos);
    expect(citizen.needs.leisure).toBe(0.5);
    expect(tracker.getHistory()).toHaveLength(0);
  });

  it("an unresolvable destination id leaves the activity inert", () => {
    clearPathCache();
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    const startPos = { ...home.entryPoint };
    const citizen = makeCitizen("citizen-1", home.id, { ...startPos });
    const activity = leisureActivity(citizen, {
      navGraph: world.navGraph,
      tracker,
      buildings: [home],
      destinationId: "nowhere",
      kind: "walk",
    });

    expect(activity.currentPhase).toBe("done");

    let time = 0;
    for (let i = 0; i < 100; i++) {
      activity.update(DT, time);
      time += DT;
    }
    expect(citizen.position).toEqual(startPos);
    expect(tracker.getHistory()).toHaveLength(0);
  });
});
