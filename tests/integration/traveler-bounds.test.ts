import { beforeEach, describe, expect, it } from "vitest";
import { CitySimulation } from "../../src/sim/city/index.js";
import { resetPathCache } from "./fixtures.js";

/** Tick duration used to drive the simulation headlessly, in seconds. */
const DT = 0.1;

/** Simulated seconds each seeded run observes. */
const OBSERVED_SECONDS = 900;

/**
 * Longest a single unbroken walk may last, in simulated seconds. The longest
 * legitimate trip crosses the 220-unit map diagonal at 3 units/second (~104s);
 * the bound leaves room for detours while still catching the defect where a
 * traveler walked indefinitely without arriving or tripping recovery.
 */
const MAX_UNBROKEN_WALK_SECONDS = 400;

/**
 * Distance a citizen may sit beyond the map extent before counting as
 * off-map. Door nodes live on the road grid inside the extent; the margin
 * absorbs floating-point drift at the boundary, not real wandering.
 */
const OFF_MAP_MARGIN = 5;

beforeEach(() => {
  resetPathCache();
});

describe("city-level traveler bounds", () => {
  it("keeps every traveler on the map and finishes every walk within a bounded budget", () => {
    const sim = new CitySimulation({ seed: 424242 });
    const halfWidth = sim.mapSize.width / 2 + OFF_MAP_MARGIN;
    const halfDepth = sim.mapSize.depth / 2 + OFF_MAP_MARGIN;

    // Continuous-travel streak per citizen, reset whenever they stop.
    const streakStart = new Map<string, number>();
    let worstStreak = 0;
    let worstOffMap: { id: string; x: number; z: number } | null = null;

    const totalTicks = Math.round(OBSERVED_SECONDS / DT);
    for (let tick = 0; tick < totalTicks; tick += 1) {
      sim.update(DT);
      for (const state of sim.getCitizenStates()) {
        const { id } = state.citizen;
        const { x, z } = state.citizen.position;

        if (Math.abs(x) > halfWidth || Math.abs(z) > halfDepth) {
          if (worstOffMap === null) {
            worstOffMap = { id, x, z };
          }
        }

        if (state.phase === "traveling") {
          const start = streakStart.get(id);
          if (start === undefined) {
            streakStart.set(id, sim.time);
          } else {
            worstStreak = Math.max(worstStreak, sim.time - start);
          }
        } else {
          streakStart.delete(id);
        }
      }
    }

    // No traveler wandered off the generated map at any point.
    expect(
      worstOffMap,
      worstOffMap === null
        ? ""
        : `citizen ${worstOffMap.id} left the map at (${String(worstOffMap.x)}, ${String(worstOffMap.z)})`
    ).toBeNull();

    // No walk lasted beyond the budget: everyone either arrives or the
    // activity's bounded recovery ends the trip.
    expect(worstStreak).toBeLessThanOrEqual(MAX_UNBROKEN_WALK_SECONDS);

    // The run was genuinely exercising travel, not an idle city.
    expect(sim.getDecisionStats().totalDecisions).toBeGreaterThan(0);
    expect(sim.getDecisionStats().staysCompleted).toBeGreaterThan(0);
  }, 120_000);

  it("holds the same bounds for other seeds", () => {
    for (const seed of [7, 2026]) {
      resetPathCache();
      const sim = new CitySimulation({ seed, population: 60 });
      const halfWidth = sim.mapSize.width / 2 + OFF_MAP_MARGIN;
      const halfDepth = sim.mapSize.depth / 2 + OFF_MAP_MARGIN;

      const streakStart = new Map<string, number>();
      let worstStreak = 0;
      let offMap = false;

      const totalTicks = Math.round(OBSERVED_SECONDS / DT);
      for (let tick = 0; tick < totalTicks; tick += 1) {
        sim.update(DT);
        for (const state of sim.getCitizenStates()) {
          const { id } = state.citizen;
          const { x, z } = state.citizen.position;
          if (Math.abs(x) > halfWidth || Math.abs(z) > halfDepth) {
            offMap = true;
          }
          if (state.phase === "traveling") {
            const start = streakStart.get(id);
            if (start === undefined) {
              streakStart.set(id, sim.time);
            } else {
              worstStreak = Math.max(worstStreak, sim.time - start);
            }
          } else {
            streakStart.delete(id);
          }
        }
      }

      expect(offMap, `seed ${seed} produced an off-map traveler`).toBe(false);
      expect(
        worstStreak,
        `seed ${seed} exceeded the walk budget`
      ).toBeLessThanOrEqual(MAX_UNBROKEN_WALK_SECONDS);
    }
  }, 180_000);
});
