import { beforeEach, describe, expect, it } from "vitest";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import {
  createScaleCityWorld,
  PopulationSim,
  SCALE_CITY_DEFINITION,
} from "../../src/sim/population.js";

/** Ticks and step size used across the behavioural checks. */
const TICKS = 600;
const DT = 0.1; // Simulated seconds per tick (a 10 Hz clock at double speed).
const WORLD_SEED = 424242;

/** Positions of every citizen, for deterministic comparison. */
function snapshot(sim: PopulationSim): { x: number; y: number; z: number }[] {
  return sim.citizens.map((c) => ({
    x: c.position.x,
    y: c.position.y,
    z: c.position.z,
  }));
}

beforeEach(() => {
  // The path cache is process-global; a fresh graph must never inherit
  // routes computed against a previous test's node ids.
  clearPathCache();
});

describe("scale city assembly", () => {
  it("generates hundreds of buildings with a door node each", () => {
    const world = createScaleCityWorld({ seed: WORLD_SEED });
    expect(world.buildings.length).toBeGreaterThanOrEqual(120);
    expect(world.city.buildings.length).toBe(world.buildings.length);

    const nodeIds = new Set(world.navGraph.nodes.map((n) => n.id));
    for (const building of world.buildings) {
      expect(nodeIds.has(`${building.id}-entry`)).toBe(true);
      expect(nodeIds.has(`${building.id}-exit`)).toBe(true);
    }
  });

  it("spawns the requested population homed across residential buildings", () => {
    for (const population of [500, 1000]) {
      clearPathCache();
      const world = createScaleCityWorld({
        seed: WORLD_SEED,
        population,
      });
      expect(world.citizens.length).toBe(population);
      const ids = new Set(world.citizens.map((c) => c.id));
      expect(ids.size).toBe(population);
      const houseIds = new Set(
        world.buildings.filter((b) => b.type === "house").map((b) => b.id)
      );
      expect(houseIds.size).toBeGreaterThan(0);
      for (const citizen of world.citizens) {
        expect(citizen.homeBuildingId).not.toBeNull();
        expect(houseIds.has(citizen.homeBuildingId!)).toBe(true);
        expect(Number.isFinite(citizen.position.x)).toBe(true);
        expect(Number.isFinite(citizen.position.z)).toBe(true);
      }
    }
  });

  it("refuses a non-positive population before generating anything", () => {
    expect(() => createScaleCityWorld({ population: 0 })).toThrow(RangeError);
    expect(() => createScaleCityWorld({ population: -5 })).toThrow(RangeError);
  });

  it("is deterministic: the same seed rebuilds the same citizens", () => {
    const first = createScaleCityWorld({ seed: WORLD_SEED, population: 500 });
    const second = createScaleCityWorld({
      seed: WORLD_SEED,
      population: 500,
    });
    expect(snapshot(new PopulationSim(first))).toEqual(
      snapshot(new PopulationSim(second))
    );
    expect(first.citizens.map((c) => [c.id, c.name, c.homeBuildingId])).toEqual(
      second.citizens.map((c) => [c.id, c.name, c.homeBuildingId])
    );
  });
});

describe("PopulationSim at scale", () => {
  it("steps 500 citizens deterministically over many ticks", () => {
    const worldA = createScaleCityWorld({
      seed: WORLD_SEED,
      population: 500,
    });
    const worldB = createScaleCityWorld({
      seed: WORLD_SEED,
      population: 500,
    });
    const simA = new PopulationSim(worldA);
    const simB = new PopulationSim(worldB);
    // Measured throughput for docs/audits/m4-8-scale-measurement.md.
    const startedAt = performance.now();
    for (let tick = 0; tick < TICKS; tick++) {
      simA.step(DT, tick);
      simB.step(DT, tick);
    }
    const elapsedMs = performance.now() - startedAt;
    console.log(
      `[m4.8] 2 × 500 citizens stepped ${TICKS} ticks (dt=${DT}s): ` +
        `${elapsedMs.toFixed(1)} ms total, ` +
        `${(elapsedMs / 2 / TICKS).toFixed(3)} ms/tick per 500 citizens`
    );
    expect(snapshot(simA)).toEqual(snapshot(simB));
  }, 60_000);

  it("keeps 1,000 citizens on the map while they make genuine progress", () => {
    const world = createScaleCityWorld({
      seed: WORLD_SEED,
      population: 1000,
      definition: SCALE_CITY_DEFINITION,
    });
    const sim = new PopulationSim(world);
    const start = world.citizens.map((c) => ({ ...c.position }));

    // Measured throughput for docs/audits/m4-8-scale-measurement.md.
    const startedAt = performance.now();
    const measuredTicks = 1000;
    for (let tick = 0; tick < measuredTicks; tick++) {
      sim.step(DT, tick);
    }
    const elapsedMs = performance.now() - startedAt;
    console.log(
      `[m4.8] ${world.buildings.length} buildings · ` +
        `1000 citizens × ${measuredTicks} ticks (dt=${DT}s): ` +
        `${elapsedMs.toFixed(1)} ms total, ` +
        `${(elapsedMs / measuredTicks).toFixed(3)} ms/tick`
    );

    const limit = Math.max(world.city.map.width, world.city.map.depth) / 2 + 40;
    let movers = 0;
    world.citizens.forEach((citizen, i) => {
      const { x, y, z } = citizen.position;
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      expect(Number.isFinite(z)).toBe(true);
      expect(Math.abs(x)).toBeLessThanOrEqual(limit);
      expect(Math.abs(z)).toBeLessThanOrEqual(limit);
      const moved = Math.hypot(x - start[i].x, z - start[i].z);
      if (moved > 1) movers++;
    });
    // A staggered cadence still leaves most residents walking within the
    // simulated minute-and-a-half these ticks cover.
    expect(movers).toBeGreaterThan(world.citizens.length * 0.5);
  }, 120_000);

  it("adapts its decision cadence without breaking determinism", () => {
    const build = () => {
      const world = createScaleCityWorld({
        seed: WORLD_SEED,
        population: 500,
      });
      const sim = new PopulationSim(world);
      sim.setDecisionInterval(3);
      for (let tick = 0; tick < 120; tick++) {
        sim.step(DT, tick);
      }
      return snapshot(sim);
    };
    expect(build()).toEqual(build());
  });

  it("keeps citizens at the vertical datum while walking hilly terrain", () => {
    const world = createScaleCityWorld({
      seed: WORLD_SEED,
      population: 500,
    });
    // Sanity: this world's terrain actually carries relief, so the datum
    // assertions below are meaningful rather than trivially flat.
    let min = Infinity;
    let max = -Infinity;
    for (const h of world.city.terrain.heights.flat()) {
      if (h < min) min = h;
      if (h > max) max = h;
    }
    expect(max - min).toBeGreaterThan(1);

    const sim = new PopulationSim(world);
    const datumY = world.citizens.map((c) => c.position.y);
    for (let tick = 0; tick < TICKS; tick++) {
      sim.step(DT, tick);
    }

    // Simulation positions never absorb terrain elevation: resting the body
    // on the surface belongs to the render side, which samples heightAt.
    world.citizens.forEach((citizen, i) => {
      expect(Math.abs(citizen.position.y - datumY[i])).toBeLessThanOrEqual(0.5);
    });
  }, 60_000);
});
