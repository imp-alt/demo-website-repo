import { describe, expect, it } from "vitest";
import { createLiveWorld, type LiveWorld } from "../../src/sim/live-world.js";
import { CleanlinessSystem } from "../../src/sim/environment/cleanliness/index.js";
import { UtilityNetwork } from "../../src/sim/municipal/utilities/index.js";
import { TrafficSystem } from "../../src/sim/traffic/index.js";
import { WasteStorageSystem } from "../../src/sim/waste/storage/index.js";
import {
  DEBUG_OVERLAY_IDS,
  MAX_EXPERIMENT_TICK_BUDGET,
  MAX_PERF_SAMPLES,
  PerfSampler,
  SimulationLaboratoryDriver,
  buildSimulationLaboratoryPanel,
  readDebugOverlays,
  type ExperimentConfig,
} from "../../src/views/simulation-laboratory/index.js";

// A small seeded live world: enough generated placements and systems to drive
// real ticks cheaply without a DOM.
const world = createLiveWorld({ seed: 7, population: 8 });

/**
 * A world whose diagnostic systems hold nothing: no road segments, no utility
 * registrations, no cleanliness districts. Every reading must stay valid —
 * zero severities and "nothing registered" rows rather than errors.
 */
function worldWithoutDiagnosticSystems(): LiveWorld {
  const bare = createLiveWorld({ seed: 7, population: 8 });
  return {
    ...bare,
    trafficSystem: new TrafficSystem({ nodes: [], edges: [] }),
    utilityNetwork: new UtilityNetwork(),
    cleanlinessSystem: new CleanlinessSystem(new WasteStorageSystem()),
  };
}

const VALID_CONFIG: ExperimentConfig = {
  name: "Rush-hour stress",
  startHour: 8,
  tickBudget: 3,
};

describe("experiment configuration", () => {
  it("refuses degenerate configs with a readable reason and changes nothing", () => {
    const driver = new SimulationLaboratoryDriver(world);
    try {
      expect(() =>
        driver.startExperiment({ ...VALID_CONFIG, name: "  " })
      ).toThrow(RangeError);
      expect(() =>
        driver.startExperiment({ ...VALID_CONFIG, startHour: 24 })
      ).toThrow(RangeError);
      expect(() =>
        driver.startExperiment({ ...VALID_CONFIG, startHour: Number.NaN })
      ).toThrow(RangeError);
      expect(() =>
        driver.startExperiment({ ...VALID_CONFIG, tickBudget: 0 })
      ).toThrow(RangeError);
      expect(() =>
        driver.startExperiment({ ...VALID_CONFIG, tickBudget: 2.5 })
      ).toThrow(RangeError);
      expect(() =>
        driver.startExperiment({
          ...VALID_CONFIG,
          tickBudget: MAX_EXPERIMENT_TICK_BUDGET + 1,
        })
      ).toThrow(RangeError);
      // The refused configs left the lab untouched: idle, no samples.
      expect(driver.experiment.status).toBe("idle");
      expect(driver.experiment.config).toBeNull();
      expect(driver.experiment.samples).toHaveLength(0);
    } finally {
      driver.destroy();
    }
  });

  it("runs configure -> start -> run-to-budget -> completed with sampled results", () => {
    const driver = new SimulationLaboratoryDriver(world);
    try {
      driver.startExperiment(VALID_CONFIG);
      expect(driver.experiment.status).toBe("running");
      // Starting pins the scenario clock to the experiment's start hour.
      expect(driver.hour).toBe(VALID_CONFIG.startHour);

      for (let expected = 1; expected <= VALID_CONFIG.tickBudget; expected++) {
        driver.step();
        expect(driver.experiment.samples).toHaveLength(expected);
        if (expected < VALID_CONFIG.tickBudget) {
          expect(driver.experiment.status).toBe("running");
        }
      }
      // The budget spent itself: the run completes automatically.
      expect(driver.experiment.status).toBe("completed");
      expect(driver.experiment.progress).toBe(1);

      const samples = driver.experiment.samples;
      // Scenario time also creeps forward one tick interval per step, so
      // samples cluster just past the pinned start hour.
      expect(
        samples.every(
          (sample) =>
            sample.hourOfDay >= VALID_CONFIG.startHour &&
            sample.hourOfDay < VALID_CONFIG.startHour + 0.5
        )
      ).toBe(true);
      expect(
        samples.every(
          (sample) => Number.isFinite(sample.costMs) && sample.costMs >= 0
        )
      ).toBe(true);
      expect(
        samples.every(
          (sample) => sample.congestion >= 0 && sample.congestion < 1
        )
      ).toBe(true);
      expect(
        samples.every(
          (sample) => sample.cleanliness >= 0 && sample.cleanliness <= 100
        )
      ).toBe(true);
      expect(
        samples.every(
          (sample) =>
            sample.utilityAvailability >= 0 && sample.utilityAvailability <= 1
        )
      ).toBe(true);
      // Ticks are recorded in order from the shared clock.
      const firstTick = samples[0]?.tickId ?? 0;
      expect(samples.map((s) => s.tickId - firstTick)).toEqual([0, 1, 2]);

      // Post-completion ticks cannot extend a finished run.
      driver.step();
      expect(driver.experiment.samples).toHaveLength(VALID_CONFIG.tickBudget);
      expect(driver.experiment.status).toBe("completed");
    } finally {
      driver.destroy();
    }
  });

  it("stops early on demand and replaces samples when restarted", () => {
    const driver = new SimulationLaboratoryDriver(world);
    try {
      driver.startExperiment(VALID_CONFIG);
      driver.step();
      driver.stopExperiment();
      expect(driver.experiment.status).toBe("stopped");
      expect(driver.experiment.samples).toHaveLength(1);
      // Stepping after the stop still runs the shared world but never records.
      driver.step();
      expect(driver.experiment.samples).toHaveLength(1);

      // A fresh start discards the previous run's samples.
      driver.startExperiment({ ...VALID_CONFIG, name: "Second run" });
      expect(driver.experiment.status).toBe("running");
      expect(driver.experiment.samples).toHaveLength(0);
      expect(driver.experiment.config?.name).toBe("Second run");
    } finally {
      driver.destroy();
    }
  });
});

describe("scenario controls over the shared clock", () => {
  it("pause halts ticks and step fires exactly one tick while paused", () => {
    const driver = new SimulationLaboratoryDriver(world);
    try {
      const before = world.clock.currentTick;
      driver.pause();
      driver.advanceFrame(1);
      expect(world.clock.currentTick).toBe(before);

      driver.step();
      expect(world.clock.currentTick).toBe(before + 1);
      driver.step();
      expect(world.clock.currentTick).toBe(before + 2);

      driver.resume();
      expect(driver.paused).toBe(false);
    } finally {
      driver.destroy();
    }
  });

  it("speed scales how much elapsed time reaches the clock", () => {
    const slow = new SimulationLaboratoryDriver(world);
    try {
      const before = world.clock.currentTick;
      // One tick interval of real time at ×1 lands exactly one tick: the
      // live world's documented per-tick span.
      slow.advanceFrame(world.tickSeconds);
      expect(world.clock.currentTick).toBe(before + 1);

      slow.setSpeed(4);
      slow.advanceFrame(world.tickSeconds);
      expect(world.clock.currentTick).toBe(before + 5);
      expect(slow.speed).toBe(4);
    } finally {
      slow.destroy();
    }
  });

  it("a time-of-day jump is observable in the next tick's traffic feed", () => {
    const driver = new SimulationLaboratoryDriver(world);
    try {
      driver.jumpToHour(7);
      expect(driver.snapshot().scenario.hour).toBe(7);
      driver.step();
      expect(world.trafficSystem.getCityTraffic().hourOfDay).toBe(7);
    } finally {
      driver.destroy();
    }
  });
});

describe("performance sampler", () => {
  it("reports finite, bounded stats with correct percentiles and rate", () => {
    const sampler = new PerfSampler();
    // Costs 1..100 ms at 100 ms spacing: a known distribution to check against.
    for (let i = 0; i < 100; i++) {
      sampler.record(i + 1, i * 100);
    }
    const stats = sampler.stats();
    expect(stats.sampleCount).toBe(100);
    expect(stats.totalTicks).toBe(100);
    expect(stats.avgMs).toBeCloseTo(50.5, 6);
    expect(stats.maxMs).toBe(100);
    expect(stats.p95Ms).toBe(95);
    expect(stats.achievedTicksPerSecond).toBeCloseTo(10, 6);
    for (const value of [stats.avgMs, stats.maxMs, stats.p95Ms]) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }
  });

  it("caps the rolling window while counting every tick ever recorded", () => {
    const sampler = new PerfSampler();
    const total = MAX_PERF_SAMPLES + 50;
    for (let i = 1; i <= total; i++) {
      sampler.record(i, i * 10);
    }
    const stats = sampler.stats();
    expect(stats.sampleCount).toBe(MAX_PERF_SAMPLES);
    expect(stats.totalTicks).toBe(total);
    // The window kept the newest samples only: costs 51..650 remain.
    expect(stats.avgMs).toBeCloseTo((51 + total) / 2, 6);
    expect(stats.maxMs).toBe(total);
    sampler.reset();
    expect(sampler.stats()).toEqual({
      sampleCount: 0,
      totalTicks: 0,
      avgMs: 0,
      maxMs: 0,
      p95Ms: 0,
      achievedTicksPerSecond: null,
    });
  });

  it("rejects invalid tick costs and starts in a valid zero state", () => {
    const sampler = new PerfSampler();
    expect(sampler.stats().achievedTicksPerSecond).toBeNull();
    expect(() => sampler.record(-1, 0)).toThrow(RangeError);
    expect(() => sampler.record(Number.NaN, 0)).toThrow(RangeError);
    expect(() => sampler.record(1, Number.POSITIVE_INFINITY)).toThrow(
      RangeError
    );
  });

  it("records wall cost for every shared tick the driver steps", () => {
    const driver = new SimulationLaboratoryDriver(world);
    try {
      driver.step();
      driver.step();
      const stats = driver.snapshot().perf;
      expect(stats.totalTicks).toBe(2);
      expect(stats.sampleCount).toBe(2);
      expect(stats.avgMs).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(stats.avgMs)).toBe(true);
      expect(Number.isFinite(stats.p95Ms)).toBe(true);
    } finally {
      driver.destroy();
    }
  });
});

describe("debug overlay reads", () => {
  it("returns one layered reading per system with severities in [0, 1]", () => {
    const snapshot = readDebugOverlays(world);
    expect(snapshot.layers.map((layer) => layer.id)).toEqual([
      ...DEBUG_OVERLAY_IDS,
    ]);
    for (const layer of snapshot.layers) {
      expect(layer.label.length).toBeGreaterThan(0);
      expect(layer.severity).toBeGreaterThanOrEqual(0);
      expect(layer.severity).toBeLessThanOrEqual(1);
      expect(layer.rows.length).toBeGreaterThan(0);
    }
  });

  it("yields valid zero-state layers for a world without diagnostics", () => {
    const snapshot = readDebugOverlays(worldWithoutDiagnosticSystems());
    expect(snapshot.layers).toHaveLength(3);
    const traffic = snapshot.layers.find((l) => l.id === "traffic");
    const utilities = snapshot.layers.find((l) => l.id === "utilities");
    const cleanliness = snapshot.layers.find((l) => l.id === "cleanliness");
    expect(traffic?.severity).toBe(0);
    expect(
      traffic?.rows.some((row) => row.value.includes("no road segments"))
    ).toBe(true);
    expect(utilities?.severity).toBe(0);
    // A fresh grid reports full availability with no open outages.
    expect(
      utilities?.rows.some((row) => row.value.includes("none active"))
    ).toBe(true);
    expect(cleanliness?.severity).toBe(0);
    expect(
      cleanliness?.rows.some((row) =>
        row.value.includes("no district registered")
      )
    ).toBe(true);
  });
});

describe("panel model", () => {
  it("builds a pure, deterministic model from a snapshot", () => {
    const driver = new SimulationLaboratoryDriver(world);
    try {
      driver.startExperiment(VALID_CONFIG);
      driver.step();
      const snapshot = driver.snapshot();
      const first = buildSimulationLaboratoryPanel(snapshot);
      const second = buildSimulationLaboratoryPanel(snapshot);
      expect(first).toEqual(second);
      expect(first.title).toBe("Simulation Laboratory");
      expect(first.subtitle).toContain("Hz clock");
      expect(
        first.experiment.some((row) => row.value.includes('"Rush-hour stress"'))
      ).toBe(true);
      expect(
        first.results.some((row) => row.label.startsWith("Congestion"))
      ).toBe(true);
      // All three overlays are visible by default in the driver snapshot.
      expect(first.overlays.map((layer) => layer.id)).toEqual([
        ...DEBUG_OVERLAY_IDS,
      ]);
      // Hidden layers drop out of the model.
      const hidden = buildSimulationLaboratoryPanel({
        ...snapshot,
        visibleOverlays: ["traffic"],
      });
      expect(hidden.overlays.map((layer) => layer.id)).toEqual(["traffic"]);
    } finally {
      driver.destroy();
    }
  });

  it("renders the pre-experiment zero state without throwing", () => {
    const driver = new SimulationLaboratoryDriver(world);
    try {
      const model = buildSimulationLaboratoryPanel(driver.snapshot([]));
      expect(
        model.experiment.some((row) => row.value.includes("none configured"))
      ).toBe(true);
      expect(
        model.results.some((row) => row.value.includes("no tick samples yet"))
      ).toBe(true);
      expect(
        model.perf.some((row) => row.value.includes("not measured yet"))
      ).toBe(true);
      expect(model.overlays).toHaveLength(0);
    } finally {
      driver.destroy();
    }
  });
});

describe("empty-world lifecycle", () => {
  it("runs an experiment and keeps readings valid over a drained world", () => {
    const drained = worldWithoutDiagnosticSystems();
    const driver = new SimulationLaboratoryDriver(drained);
    try {
      driver.startExperiment({ ...VALID_CONFIG, tickBudget: 2 });
      driver.step();
      driver.step();
      expect(driver.experiment.status).toBe("completed");
      const snapshot = driver.snapshot();
      expect(snapshot.perf.sampleCount).toBe(2);
      expect(
        snapshot.experiment.samples.every((s) => s.utilityAvailability === 1)
      ).toBe(true);
      const model = buildSimulationLaboratoryPanel(snapshot);
      expect(model.results).toHaveLength(4);
    } finally {
      driver.destroy();
    }
  });
});
