import { beforeEach, describe, expect, it } from "vitest";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import {
  createLiveWorld,
  LIVE_TICK_SECONDS,
  REAL_SECONDS_PER_SIM_DAY,
  SIM_DAY_SECONDS,
  TICK_RATE_HZ,
  type LiveWorld,
} from "../../src/sim/live-world.js";
import {
  SCENARIO_DAY_TICKS,
  SCENARIO_SECONDS_PER_DAY,
} from "../../src/scenarios/types.js";

const SEED = 424242;
/** Mid-size generated city: enough citizens for a meaningful median. */
const POPULATION = 60;
const CAMERA = { x: 0, y: 0, z: 0 };

beforeEach(() => {
  // The path cache is process-global; a fresh graph must never inherit
  // routes computed against a previous test's node ids.
  clearPathCache();
});

function makeWorld(): LiveWorld {
  return createLiveWorld({ seed: SEED, population: POPULATION });
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

describe("the documented time model", () => {
  it("builds the live world at the stated tick scale and day length", () => {
    const world = makeWorld();
    expect(world.tickSeconds).toBe(LIVE_TICK_SECONDS);
    // Stated scale: at 1× speed one simulated second elapses per real
    // second (tick rate × per-tick interval).
    expect(world.tickSeconds * TICK_RATE_HZ).toBeCloseTo(1);
    // A simulated day plays out inside the two-to-five-real-minute band.
    expect(REAL_SECONDS_PER_SIM_DAY).toBeGreaterThanOrEqual(120);
    expect(REAL_SECONDS_PER_SIM_DAY).toBeLessThanOrEqual(300);
    // The scenario clock and the visible sky run on the same day length.
    expect(SCENARIO_SECONDS_PER_DAY).toBe(SIM_DAY_SECONDS);
    expect(SCENARIO_DAY_TICKS).toBe(SIM_DAY_SECONDS / LIVE_TICK_SECONDS);
  });
});

describe("journey durations under the time model", () => {
  it("keeps the median trip a small fraction of the simulated day", () => {
    const world = makeWorld();
    // Two simulated days: 2 × SIM_DAY_SECONDS of simulated time. Cycling
    // the hour feed lets decisions see a realistic day/night schedule.
    const ticksPerDay = SIM_DAY_SECONDS / world.tickSeconds;
    const totalTicks = ticksPerDay * 2;
    for (let tick = 1; tick <= totalTicks; tick++) {
      const elapsedDays = (tick * world.tickSeconds) / SIM_DAY_SECONDS;
      const hourOfDay = (8 + elapsedDays * 24) % 24;
      world.stepTick(tick, hourOfDay, CAMERA);
    }

    // Pair each citizen's journaled commits with their observed arrivals;
    // both journals are bounded, so the shorter side wins the pairing.
    const durations: number[] = [];
    for (const citizen of world.populationSim.citizens) {
      const journeys = world.populationSim.journeysOf(citizen.id);
      const arrivals = world.populationSim.arrivalsOf(citizen.id);
      const pairs = Math.min(journeys.length, arrivals.length);
      for (let i = 0; i < pairs; i++) {
        const duration = arrivals[i].time - journeys[i].time;
        if (duration >= 0) {
          durations.push(duration);
        }
      }
    }

    // A meaningful sample: two days of errands and commutes across 60
    // citizens journal far more than this floor.
    expect(durations.length).toBeGreaterThan(50);

    // The acceptance bound: the median trip completes within 60 simulated
    // seconds — at most a quarter of the 240-second simulated day, so a
    // citizen can live a full daily cycle instead of commuting forever.
    expect(median(durations)).toBeLessThanOrEqual(60);
  }, 180_000);
});
