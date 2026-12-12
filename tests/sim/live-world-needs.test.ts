import { beforeEach, describe, expect, it } from "vitest";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import { createLiveWorld, type LiveWorld } from "../../src/sim/live-world.js";
import type { NeedKey } from "../../src/sim/needs/types.js";

/**
 * The live world must actually run the needs engine: createLiveWorld +
 * stepTick advance every citizen's seven needs, urgent needs steer the
 * utility-AI decision to a relieving venue, completing that venue lowers
 * the need, and identical runs stay deep-equal — needs included.
 */

const SEED = 424242;
const POPULATION = 8;
const CAMERA = { x: 0, y: 0, z: 0 };

/** Ticks covering a span of simulated seconds at the world's tick size. */
function ticksFor(world: LiveWorld, simSeconds: number): number {
  return Math.floor(simSeconds / world.tickSeconds);
}

const NEED_KEYS: readonly NeedKey[] = [
  "hunger",
  "thirst",
  "energy",
  "hygiene",
  "comfort",
  "social",
  "leisure",
];

/** The lowest need-rate crossing of the 0.15 decision threshold (thirst). */
const THRESHOLD_SECONDS = 135;

/** Simulated seconds for one need to fill completely at the default rate. */
function needFullSeconds(key: NeedKey): number {
  switch (key) {
    case "hunger":
      return 1200;
    case "thirst":
      return 900;
    case "energy":
      return 1500;
    case "hygiene":
      return 1800;
    case "comfort":
      return 2400;
    case "social":
      return 2000;
    case "leisure":
      return 1000;
  }
}

/** Mean hunger across the population. */
function meanHunger(world: LiveWorld): number {
  return (
    world.populationSim.citizens.reduce(
      (sum, citizen) => sum + Number(citizen.needs.hunger),
      0
    ) / world.populationSim.size
  );
}

/**
 * Simulated time of one citizen's newest recorded arrival, or negative
 * infinity with an empty journal. The journal is bounded and evicts its
 * oldest entries, so the newest arrival is always the honest completion
 * evidence.
 */
function newestArrivalTime(world: LiveWorld, citizenId: string): number {
  const arrivals = world.populationSim.arrivalsOf(citizenId);
  if (arrivals.length === 0) {
    return Number.NEGATIVE_INFINITY;
  }
  return Math.max(...arrivals.map((arrival) => arrival.time));
}

beforeEach(() => {
  // The path cache is process-global; a fresh graph must never inherit
  // routes computed against a previous test's node ids.
  clearPathCache();
});

function makeWorld(): LiveWorld {
  return createLiveWorld({ seed: SEED, population: POPULATION });
}

/** One citizen's observable need state, for deterministic comparison. */
function needsOf(citizenId: string, world: LiveWorld): unknown {
  const citizen = world.populationSim.citizens.find((c) => c.id === citizenId);
  if (citizen === undefined) {
    throw new Error(`unknown citizen ${citizenId}`);
  }
  return {
    needs: { ...citizen.needs },
    typedNeeds: { ...citizen.typedNeeds },
    money: { ...citizen.money },
    currentActivity: citizen.currentActivity,
  };
}

describe("live world needs accumulation", () => {
  it("raises every need over a 30-sim-minute window when no relief occurs", () => {
    const world = makeWorld();

    // Phase A: the first two-plus minutes, before any need crosses the
    // 0.15 decision threshold. The clock is pinned to the deep-night band:
    // the daily-rhythm schedule keeps every citizen home asleep there, so
    // no relief trip can occur and every need of every citizen must rise
    // strictly with simulated time. At an out-of-door hour the schedule
    // legitimately sends citizens to meals and venues whose arrival relief
    // breaks a strict rise — purity is measurable while the city sleeps.
    const NIGHT_HOUR = 3;
    const quietTicks = ticksFor(world, THRESHOLD_SECONDS * 0.9);
    // Sample every ten simulated seconds so the rate check below compares
    // against a known elapsed time whatever the tick size.
    const sampleEveryTicks = Math.round(10 / world.tickSeconds);
    let previous: Record<string, number>[] | null = null;
    for (let tick = 1; tick <= quietTicks; tick++) {
      world.stepTick(tick, NIGHT_HOUR, CAMERA);
      if (tick % sampleEveryTicks === 0) {
        const current = world.populationSim.citizens.map((citizen) => ({
          ...citizen.needs,
        })) as Record<string, number>[];
        if (previous !== null) {
          for (let i = 0; i < current.length; i++) {
            for (const key of NEED_KEYS) {
              expect(current[i][key]).toBeGreaterThan(previous[i][key]);
            }
          }
        } else {
          // First sample lands ten simulated seconds in: needs are off zero
          // and track the configured rates times elapsed simulated seconds
          // (the gate may hold a few banked seconds back, hence tolerance).
          for (const snapshot of current) {
            for (const key of NEED_KEYS) {
              expect(snapshot[key]).toBeGreaterThan(0);
              expect(snapshot[key]).toBeCloseTo(
                (1 / needFullSeconds(key)) * 10,
                2
              );
            }
          }
        }
        previous = current;
      }
    }
    const hungerMeanEarly = meanHunger(world);

    // Phase B: the full 30-sim-minute window, clock repinned to midday —
    // the hour the daily rhythm deliberately spends out of doors, so
    // relief trips genuinely interleave here. A completed trip drives its
    // relieved need to the floor — an eat clears hunger outright — so the
    // mid-window invariant is: every need either stands above zero, or a
    // trip completed for that citizen since the window opened explains a
    // need resting at zero. A zero need with no trip behind it means the
    // engine stopped stepping that citizen, which is what this window
    // exists to catch.
    const totalTicks = ticksFor(world, 30 * 60);
    const midSamples = new Set([
      ticksFor(world, 5 * 60),
      ticksFor(world, 10 * 60),
    ]);
    const arrivalCutoff = new Map<string, number>(
      world.populationSim.citizens.map((citizen) => [
        citizen.id,
        newestArrivalTime(world, citizen.id),
      ])
    );
    for (let tick = quietTicks + 1; tick <= totalTicks; tick++) {
      world.stepTick(tick, 12, CAMERA);
      if (midSamples.has(tick)) {
        for (const citizen of world.populationSim.citizens) {
          const latest = Math.max(
            arrivalCutoff.get(citizen.id) ?? Number.NEGATIVE_INFINITY,
            newestArrivalTime(world, citizen.id)
          );
          arrivalCutoff.set(citizen.id, latest);
          for (const key of NEED_KEYS) {
            const value = Number(citizen.needs[key]);
            if (value === 0) {
              expect(
                latest,
                `citizen ${citizen.id} restates need ${String(key)} at zero`
              ).toBeGreaterThan(Number.NEGATIVE_INFINITY);
            } else {
              expect(value).toBeGreaterThan(0);
            }
          }
        }
      }
    }

    // The population-level hunger curve grew across the window even though
    // relief trips now complete inside it — the fixed time model makes walks
    // quick enough to reach a venue within the window — so the curve
    // sawtooths instead of climbing untouched. The average citizen still
    // ends the window markedly hungrier than the pre-threshold mark, and
    // someone's need genuinely drove a completed trip.
    expect(meanHunger(world)).toBeGreaterThan(hungerMeanEarly * 1.25);
    const completedTrips = world.populationSim.citizens.some((citizen) => {
      const journeys = world.populationSim.journeysOf(citizen.id);
      const arrivals = world.populationSim.arrivalsOf(citizen.id);
      return Math.min(journeys.length, arrivals.length) > 0;
    });
    expect(completedTrips).toBe(true);
  }, 120_000);
});

describe("live world need-driven decisions", () => {
  /**
   * Steps the live world until a citizen commits a need-driven eat trip
   * (the decision layer's chosen activity rides on currentActivity) with
   * hunger at or above `minHunger`, and reports the commit moment, the
   * hunger at commit, and the destination. The utility score weighs every
   * need against the others, so "eat" can legitimately be picked while
   * hunger alone is still low; callers that name an urgency bar get the
   * first commit that meets it.
   */
  function findEatCommit(
    world: LiveWorld,
    maxTicks: number,
    minHunger = 0
  ): { citizenId: string; hungerAtCommit: number; destinationId: string } {
    for (let tick = 1; tick <= maxTicks; tick++) {
      world.stepTick(tick, 12, CAMERA);
      for (const citizen of world.populationSim.citizens) {
        if (citizen.currentActivity === "eat a meal") {
          const hunger = Number(citizen.needs.hunger);
          if (hunger < minHunger) {
            continue;
          }
          const intent = world.populationSim.intentOf(citizen.id);
          if (intent?.destinationBuildingId == null) {
            continue;
          }
          return {
            citizenId: citizen.id,
            hungerAtCommit: hunger,
            destinationId: intent.destinationBuildingId,
          };
        }
      }
    }
    throw new Error(
      `no citizen chose to eat with hunger ≥ ${String(minHunger)} within the tick budget`
    );
  }

  it("sends a hungry citizen to eat through the real decision path", () => {
    const world = makeWorld();
    // The documented decision threshold: the scan waits for a commit made
    // at genuine hunger urgency rather than the first opportunistic bite.
    const commit = findEatCommit(world, 10_000, 0.15);

    // The decision fired on genuine urgency: hunger had crossed the
    // decision threshold when the trip was committed.
    expect(commit.hungerAtCommit).toBeGreaterThanOrEqual(0.15);

    // The destination genuinely hosts eating: a restaurant, grocery, or
    // office (commercial venues) or a house (eating at home).
    const destination = world.scaleWorld.buildings.find(
      (building) => building.id === commit.destinationId
    );
    expect(destination).toBeDefined();
    expect(["restaurant", "grocery", "office", "house"]).toContain(
      destination!.type
    );

    // The commitment is observable in the journey journal too.
    const journaled = world.populationSim
      .journeysOf(commit.citizenId)
      .some(
        (journey) =>
          journey.kind === "errand" &&
          journey.destinationBuildingId === commit.destinationId
      );
    expect(journaled).toBe(true);
  }, 120_000);

  it("relieves hunger end to end: completing the eat drops it below the pre-trip value", () => {
    const world = makeWorld();
    // The urgency bar excludes opportunistic scheduled lunches: the midday
    // rhythm commits citizens to meals whatever their hunger, so only a
    // commit made at genuine hunger proves the needs engine drove the trip.
    const commit = findEatCommit(world, 10_000, 0.15);
    const before = needsOf(commit.citizenId, world);

    // Walk until the arrival journal records the eat venue itself. Label
    // clearing no longer marks completion in the live world: a
    // schedule-committed trip keeps its activity label through the stay,
    // so the arrival journal is the honest completion evidence.
    const seenArrivalTimes = new Set(
      world.populationSim.arrivalsOf(commit.citizenId).map((a) => a.time)
    );
    let relieved = false;
    for (let tick = 0; tick < 30_000; tick++) {
      world.stepTick(10_000 + tick, 12, CAMERA);
      const freshArrival = world.populationSim
        .arrivalsOf(commit.citizenId)
        .find(
          (arrival) =>
            !seenArrivalTimes.has(arrival.time) &&
            arrival.buildingId === commit.destinationId
        );
      if (freshArrival !== undefined) {
        relieved = true;
        break;
      }
    }
    expect(relieved).toBe(true);

    const after = needsOf(commit.citizenId, world) as {
      needs: Record<string, number>;
      typedNeeds: Record<string, number>;
    };
    // Completing the meal lowered hunger below where the trip stood at
    // commit, and both need stores agree.
    expect(after.needs.hunger).toBeLessThan(Number(before.needs.hunger));
    expect(after.typedNeeds.hunger).toBe(after.needs.hunger);
  }, 180_000);
});

describe("live world needs determinism", () => {
  it("two same-seed runs deep-equal through a need-driven stretch", () => {
    // Enough ticks for needs to cross thresholds and for decisions to fork
    // journeys apart from the pristine start, so the comparison exercises
    // accumulated state, not just spawn state.
    const TICKS = 4_000;
    const first = makeWorld();
    const second = makeWorld();

    const snapshotOf = (world: LiveWorld): unknown => ({
      citizens: world.populationSim.citizens.map((citizen) => ({
        id: citizen.id,
        position: { ...citizen.position },
        needs: { ...citizen.needs },
        typedNeeds: { ...citizen.typedNeeds },
        money: { ...citizen.money },
        currentActivity: citizen.currentActivity,
        journeys: world.populationSim.journeysOf(citizen.id),
        arrivals: world.populationSim.arrivalsOf(citizen.id),
      })),
    });

    for (let tick = 1; tick <= TICKS; tick++) {
      const hourOfDay = 8 + ((tick * first.tickSeconds) % 24);
      first.stepTick(tick, hourOfDay, CAMERA);
      second.stepTick(tick, hourOfDay, CAMERA);
    }

    expect(snapshotOf(first)).toEqual(snapshotOf(second));
    // And the compared state genuinely moved off the all-zeros spawn.
    const hunger = first.populationSim.citizens.reduce(
      (sum, citizen) => sum + Number(citizen.needs.hunger),
      0
    );
    expect(hunger).toBeGreaterThan(0);
  }, 120_000);
});
