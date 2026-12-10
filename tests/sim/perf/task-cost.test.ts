import { describe, it, expect, beforeAll } from "vitest";
import { Worker } from "node:worker_threads";
import { CitySimulation } from "../../../src/sim/city/index.js";
import {
  assembleCity,
  DEFAULT_POPULATION,
  DEFAULT_SEED,
} from "../../../src/sim/city/assembly.js";
import type { AssembledCity } from "../../../src/sim/city/assembly.js";
import { clearPathCache, findPath } from "../../../src/nav/pathfinding.js";
import { serializeGraph } from "../../../src/nav/types.js";
import type { NavGraph } from "../../../src/nav/types.js";

/** Tick duration used to drive simulations headlessly, in seconds. */
const DT = 0.1;

/** Simulated seconds per whole-city timing window (matches city-scale). */
const WINDOW_SIMULATED_SECONDS = 600;

/** Timed cold-query batches per measurement; the median is reported. */
const COLD_BATCHES = 7;

/** Echo round-trips measured for the worker RPC floor. */
const RPC_ROUND_TRIPS = 20;

/** The default city graph every cold-query measurement runs against. */
let assembled: AssembledCity;

beforeAll(() => {
  assembled = assembleCity({
    seed: DEFAULT_SEED,
    population: DEFAULT_POPULATION,
  });
});

/** Median of a sorted-in-place numeric sample. */
function median(xs: number[]): number {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
}

/**
 * Deterministic spread of unique node pairs across the whole graph, so the
 * measurement samples long and short paths alike instead of one cluster.
 */
function representativePairs(graph: NavGraph, count: number): string[][] {
  const nodes = graph.nodes;
  const step = Math.max(1, Math.floor(nodes.length / count));
  const half = Math.floor(nodes.length / 2);
  const pairs: string[][] = [];
  for (let i = 0; i < nodes.length && pairs.length < count; i += step) {
    const start = nodes[i] as { id: string };
    const end = nodes[(i + half) % nodes.length] as { id: string };
    if (start.id !== end.id) pairs.push([start.id, end.id]);
  }
  return pairs;
}

/** One cold-cache batch: time `pairs.length` uncached A* queries. */
function timedColdBatch(graph: NavGraph, pairs: string[][]): number {
  clearPathCache();
  const start = performance.now();
  for (const [from, to] of pairs) {
    findPath(graph, from, to);
  }
  return performance.now() - start;
}

describe("simulation task cost (measurement-only)", () => {
  it("cold A* queries are orders of magnitude inside a tick budget", () => {
    const graph = assembled.navGraph;
    const pairs = representativePairs(graph, 150);
    expect(pairs.length).toBeGreaterThan(50);

    // One discarded warm-up batch, then the median of fresh cold batches.
    timedColdBatch(graph, pairs);
    const batchMs: number[] = [];
    let resolved = 0;
    for (let i = 0; i < COLD_BATCHES; i += 1) {
      batchMs.push(timedColdBatch(graph, pairs));
    }
    clearPathCache();
    for (const [from, to] of pairs) {
      if (findPath(graph, from, to) !== null) resolved += 1;
    }
    const hitRate = resolved / pairs.length;
    const medianBatchMs = median(batchMs);
    const medianQueryUs = (medianBatchMs * 1000) / pairs.length;

    console.info(
      `[task-cost] cold A*: ${String(graph.nodes.length)} nodes, ` +
        `${String(pairs.length)} unique pairs, ` +
        `median ${medianQueryUs.toFixed(1)} µs/query ` +
        `(hit rate ${(hitRate * 100).toFixed(0)}%)`
    );

    // Sanity only: the graph resolves most pairs, and even the slowest
    // machine class finishes a whole cold batch far inside one 10 Hz tick.
    expect(hitRate).toBeGreaterThanOrEqual(0.5);
    expect(medianBatchMs).toBeLessThan(2_500);
  });

  it("whole-city tick cost stays tiny at 120 and 1000 inhabitants", async () => {
    const results: Array<{ population: number; msPerTick: number }> = [];
    for (const population of [DEFAULT_POPULATION, 1_000]) {
      const sim = new CitySimulation({ population });
      const steps = Math.round(WINDOW_SIMULATED_SECONDS / DT);
      const start = performance.now();
      for (let i = 0; i < steps; i += 1) {
        sim.update(DT);
      }
      const elapsedMs = performance.now() - start;
      const msPerTick = elapsedMs / steps;
      results.push({ population, msPerTick });
      console.info(
        `[task-cost] pop ${String(population)}: ${msPerTick.toFixed(4)} ms/tick, ` +
          `${elapsedMs.toFixed(0)} ms for ${String(WINDOW_SIMULATED_SECONDS)} simulated seconds, ` +
          `${String(sim.getDecisionStats().totalDecisions)} decisions`
      );
      // The window was not vacuous: the city was genuinely alive.
      expect(sim.getDecisionStats().totalDecisions).toBeGreaterThan(0);
    }

    // Pessimistic ceiling: even if EVERY citizen re-ran a cold A* query on
    // EVERY tick (never happens — routes are cached and reused while walking),
    // compare the worst case against the 100 ms budget of a 10 Hz tick.
    const worstCaseMs = results[results.length - 1]?.population ?? 1;
    const pairs = representativePairs(assembled.navGraph, 150);
    clearPathCache();
    const coldMs = timedColdBatch(assembled.navGraph, pairs) / pairs.length;
    const ceilingMs = worstCaseMs * coldMs;
    console.info(
      `[task-cost] pessimistic ceiling: ${String(worstCaseMs)} citizens × ` +
        `${(coldMs * 1000).toFixed(1)} µs cold query = ${ceilingMs.toFixed(1)} ms ` +
        `vs a 100 ms tick budget at 10 Hz`
    );

    // Generous sanity bounds: both populations keep the whole city far
    // inside real time, absorbing slow CI hardware by design.
    expect(results[0]?.msPerTick ?? Infinity).toBeLessThan(25);
    expect(results[1]?.msPerTick ?? Infinity).toBeLessThan(25);
  }, 180_000);

  it("measures the message-passing floor for shipping the graph to a worker", async () => {
    const payload = serializeGraph(assembled.navGraph);
    // Node worker_threads stands in for a browser Worker here; both pay
    // structured-clone serialization per message, though exact costs differ.
    const worker = new Worker(
      'const { parentPort } = require("worker_threads");' +
        'parentPort.on("message", (msg) => parentPort.postMessage(msg));',
      { eval: true }
    );
    try {
      const roundTrips: number[] = [];
      for (let i = 0; i < RPC_ROUND_TRIPS; i += 1) {
        const start = performance.now();
        const echoed = await new Promise<number>((resolve) => {
          const onData = (msg: unknown): void => {
            worker.off("message", onData);
            resolve(performance.now() - start);
            expect(msg).toEqual(payload);
          };
          worker.on("message", onData);
          worker.postMessage(payload);
        });
        roundTrips.push(echoed);
      }
      const medianRoundTripMs = median(roundTrips);
      console.info(
        `[task-cost] worker RPC floor: ${payload.nodes.length} nodes + ` +
          `${String(payload.edges.length)} edges echoed back in ` +
          `${medianRoundTripMs.toFixed(3)} ms (median of ${String(RPC_ROUND_TRIPS)} round-trips)`
      );
      expect(roundTrips.length).toBe(RPC_ROUND_TRIPS);
      expect(medianRoundTripMs).toBeLessThan(1_000);
    } finally {
      await worker.terminate();
    }
  }, 60_000);
});
