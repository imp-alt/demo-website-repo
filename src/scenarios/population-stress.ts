import type { Position } from "../core/types/index.js";
import { clearPathCache } from "../nav/pathfinding.js";
import { createLiveWorld } from "../sim/live-world.js";
import type { Scenario } from "./types.js";

/** The work-day hour the measurement ticks run under. */
const MEASURE_HOUR = 8;

// Population ladder in ascending order, bounded so a demonstration stays
// interactive: the top rung is the app's scale target.
const POPULATION_LADDER: readonly number[] = [100, 250, 500, 1000];

/** Ticks stepped to warm caches, then ticks timed per rung. */
const WARMUP_TICKS = 5;
const MEASURED_TICKS = 45;

function centreOf(buildings: readonly { position: Position }[]): Position {
  if (buildings.length === 0) {
    return { x: 0, y: 0, z: 0 };
  }
  let x = 0;
  let y = 0;
  let z = 0;
  for (const building of buildings) {
    x += building.position.x;
    y += building.position.y;
    z += building.position.z;
  }
  return {
    x: x / buildings.length,
    y: y / buildings.length,
    z: z / buildings.length,
  };
}

interface RungMeasurement {
  readonly population: number;
  readonly buildings: number;
  readonly buildMs: number;
  readonly msPerTick: number;
}

/** Builds one dedicated live world and times full-tick steps through it. */
function measureRung(seed: number, population: number): RungMeasurement {
  // The path cache is process-global and keyed by node ids; a fresh graph
  // must never inherit routes computed against another world's nodes.
  clearPathCache();
  const buildStart = performance.now();
  const world = createLiveWorld({ seed, population });
  const camera = centreOf(world.scaleWorld.buildings);
  const buildMs = performance.now() - buildStart;

  let tick = 0;
  for (let i = 0; i < WARMUP_TICKS; i += 1) {
    tick += 1;
    world.stepTick(tick, MEASURE_HOUR, camera);
  }
  const measureStart = performance.now();
  for (let i = 0; i < MEASURED_TICKS; i += 1) {
    tick += 1;
    world.stepTick(tick, MEASURE_HOUR, camera);
  }
  const totalMs = performance.now() - measureStart;
  return {
    population,
    buildings: world.scaleWorld.buildings.length,
    buildMs,
    msPerTick: totalMs / MEASURED_TICKS,
  };
}

function formatRung(measurement: RungMeasurement): string {
  const sustainableTicksPerSecond =
    1000 / Math.max(measurement.msPerTick, 0.0001);
  const headroom = sustainableTicksPerSecond / 10;
  return (
    `${String(measurement.population)} residents across ` +
    `${String(measurement.buildings)} buildings — assembled in ` +
    `${measurement.buildMs.toFixed(0)} ms, full-population ticks cost ` +
    `${measurement.msPerTick.toFixed(3)} ms, implying about ` +
    `${sustainableTicksPerSecond.toFixed(0)} ticks/s sustained ` +
    `(×${headroom.toFixed(1)} the app's 10 Hz clock)`
  );
}

/**
 * Population Stress Test: assembles dedicated live worlds at ascending
 * populations — built with the very seed and definition the demo city uses —
 * and times genuine full-tick steps through each. The throughput curve on
 * the timeline is measured wall-clock cost of the real simulation core, on
 * this machine, at run time; no figure is prerecorded or extrapolated.
 */
export const populationStress: Scenario = {
  id: "population-stress",
  title: "Population Stress Test",
  capability:
    "Measure the sim under load: dedicated cities at 100, 250, 500 and 1,000 " +
    "residents are assembled and timed tick by tick, reporting the real " +
    "throughput curve on the machine running the demonstration.",
  startHour: MEASURE_HOUR,
  // The whole ladder is measured synchronously during the baseline moment;
  // one further tick closes the run.
  tickBudget: 1,

  observe(context) {
    if (context.elapsedTicks !== 0) {
      return [];
    }
    const seed = context.world.scaleWorld.seed;
    const lines: string[] = [
      `Assembling four dedicated cities and timing ${String(MEASURED_TICKS)} ` +
        `full-population ticks through each:`,
    ];
    try {
      for (const population of POPULATION_LADDER) {
        lines.push(formatRung(measureRung(seed, population)));
      }
    } finally {
      // Leave no routes behind for other scenarios' graphs to inherit.
      clearPathCache();
    }
    lines.push(
      "Every figure above is wall-clock cost of the genuine simulation core " +
        "on this machine — rerun to see your hardware's curve."
    );
    return lines;
  },
};
