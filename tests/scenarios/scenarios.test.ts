import { beforeEach, describe, expect, it } from "vitest";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import { createLiveWorld, type LiveWorld } from "../../src/sim/live-world.js";
import { ELECTRICITY } from "../../src/core/types/index.js";
import {
  ScenarioRunner,
  type ScenarioRunnerSnapshot,
} from "../../src/scenarios/runner.js";
import { SCENARIOS, findScenario } from "../../src/scenarios/registry.js";
import { buildScenarioPanel } from "../../src/scenarios/model.js";
import { journeysSince } from "../../src/scenarios/readings.js";
import type { Scenario } from "../../src/scenarios/types.js";

// A small seeded live world: enough generated placements and systems to
// drive real ticks cheaply without a DOM, mirroring tests/sim conventions.
const SEED = 424242;
const POPULATION = 60;

beforeEach(() => {
  // The path cache is process-global; a fresh graph must never inherit
  // routes computed against a previous test's node ids.
  clearPathCache();
});

function makeWorld(population: number = POPULATION): LiveWorld {
  return createLiveWorld({ seed: SEED, population });
}

function requireScenario(id: string): Scenario {
  const scenario = findScenario(id);
  if (scenario === null || scenario === undefined) {
    throw new Error(`scenario "${id}" is missing from the registry`);
  }
  return scenario;
}

interface CompletedRun {
  readonly runner: ScenarioRunner;
  readonly steps: number;
  readonly snapshot: ScenarioRunnerSnapshot;
}

/**
 * Drives a scenario to completion one clock tick at a time. Every clock
 * tick fires the runner's handler, which steps the shared world exactly
 * once and records whatever the scenario observed; `sample` reads the
 * world right after each step, so tests assert what the simulation
 * genuinely produced rather than what the narration claims.
 */
function runToCompletion(
  world: LiveWorld,
  scenario: Scenario,
  sample?: (elapsedTicks: number) => void
): CompletedRun {
  const runner = new ScenarioRunner(world);
  runner.start(scenario);
  let steps = 0;
  const cap = scenario.tickBudget + 5;
  while (runner.status === "running" && steps < cap) {
    world.clock.tick();
    steps += 1;
    sample?.(steps);
  }
  const snapshot = runner.snapshot();
  runner.destroy();
  return { runner, steps, snapshot };
}

function citizenPositions(world: LiveWorld): number[] {
  return world.populationSim.citizens.flatMap((citizen) => [
    citizen.position.x,
    citizen.position.y,
    citizen.position.z,
  ]);
}

describe("scenario registry", () => {
  it("offers exactly the eight named demonstration scenarios", () => {
    expect(SCENARIOS.map((scenario) => scenario.id)).toEqual([
      "a-day-in-the-life",
      "rush-hour",
      "lunch-break",
      "supply-shortage",
      "garbage-crisis",
      "economic-circulation",
      "nightfall",
      "population-stress",
    ]);
    expect(new Set(SCENARIOS.map((scenario) => scenario.title)).size).toBe(8);
    for (const scenario of SCENARIOS) {
      expect(scenario.capability.length).toBeGreaterThan(0);
      expect(scenario.tickBudget).toBeGreaterThan(0);
    }
    expect(findScenario("no-such-scenario")).toBeUndefined();
  });
});

describe("A Day in the Life", () => {
  it("runs a full simulated day and narrates its genuine phases", () => {
    const world = makeWorld();
    const scenario = requireScenario("a-day-in-the-life");
    // One scenario day spans SCENARIO_DAY_TICKS ticks at 0.05 h per tick.
    const congestionByHour = new Map<number, number>();
    const { steps, snapshot } = runToCompletion(world, scenario, (elapsed) => {
      const hour = 5 + elapsed * 0.05;
      const congestion = world.trafficSystem.getCityTraffic().averageCongestion;
      const rounded = Math.round(hour * 100) / 100;
      const existing = congestionByHour.get(rounded);
      congestionByHour.set(rounded, Math.max(existing ?? 0, congestion));
    });

    expect(snapshot.status).toBe("completed");
    expect(steps).toBeLessThanOrEqual(scenario.tickBudget);
    // Baseline plus one line per phase mark across the day.
    expect(snapshot.observations.length).toBeGreaterThanOrEqual(7);
    const texts = snapshot.observations.map((observation) => observation.text);
    expect(texts.some((text) => text.includes("Morning commute"))).toBe(true);
    expect(texts.some((text) => text.includes("Midnight"))).toBe(true);

    // The genuine signal: the morning rush window lifts congestion above
    // the middle-of-the-night level on the very same road grid.
    const morningPeak = Math.max(
      ...[7, 7.5, 8, 8.5, 9].map(
        (hour) => congestionByHour.get(hour) ?? Number.NaN
      )
    );
    const midnight = congestionByHour.get(24) ?? Number.NaN;
    expect(Number.isFinite(morningPeak)).toBe(true);
    expect(Number.isFinite(midnight)).toBe(true);
    expect(morningPeak).toBeGreaterThan(midnight);
  });
});

describe("Rush Hour", () => {
  it("shows congestion rise with the rush window and drain after it", () => {
    const world = makeWorld();
    const scenario = requireScenario("rush-hour");
    // Hour marks land on elapsed ticks as (hour - 6.5) / 0.05.
    let offPeakMax = 0;
    let inWindowMax = 0;
    let sawRushHour = false;
    let afterWindowSample = Number.NaN;
    const { snapshot } = runToCompletion(world, scenario, (elapsed) => {
      const hour = 6.5 + elapsed * 0.05;
      const traffic = world.trafficSystem.getCityTraffic();
      if (traffic.isRushHour) {
        sawRushHour = true;
      }
      if (hour >= 7 && hour < 9) {
        inWindowMax = Math.max(inWindowMax, traffic.averageCongestion);
      } else if (hour < 7) {
        offPeakMax = Math.max(offPeakMax, traffic.averageCongestion);
      }
      if (elapsed === scenario.tickBudget) {
        afterWindowSample = traffic.averageCongestion;
      }
    });

    expect(snapshot.status).toBe("completed");
    expect(sawRushHour).toBe(true);
    // The window's virtual commuter demand measurably outweighs whatever
    // real vehicles alone put on the grid, both before and after it.
    expect(inWindowMax).toBeGreaterThan(offPeakMax);
    expect(afterWindowSample).toBeLessThan(inWindowMax);
    expect(Number.isFinite(afterWindowSample)).toBe(true);
  });
});

describe("Lunch Break", () => {
  it("journals real journey commitments while midday commerce is open", () => {
    const world = makeWorld();
    const scenario = requireScenario("lunch-break");
    const startTick = world.clock.currentTick;
    let maxWalking = 0;
    const { snapshot } = runToCompletion(world, scenario, () => {
      for (const citizen of world.populationSim.citizens) {
        const intent = world.populationSim.intentOf(citizen.id);
        if (intent !== null && intent.state === "walking") {
          maxWalking += 1;
        }
      }
    });

    expect(snapshot.status).toBe("completed");
    const texts = snapshot.observations.map((observation) => observation.text);
    expect(texts.some((text) => text.includes("Midday rush"))).toBe(true);
    expect(texts.some((text) => text.includes("new journeys committed"))).toBe(
      true
    );

    // The decision journals are the evidence: residents really committed
    // journeys during the pinned lunch window, and residents really walked.
    const journeys = journeysSince(world, startTick);
    expect(journeys.total).toBeGreaterThan(0);
    expect(maxWalking).toBeGreaterThan(0);
  });
});

describe("Supply Shortage", () => {
  it("collapses grid availability during an outage and recovers after restore", () => {
    const world = makeWorld();
    const scenario = requireScenario("supply-shortage");
    let minAvailability = 1;
    let maxNonOperational = 0;
    let nonOperationalAtRestore = 0;
    let operationalAtEnd = 0;
    let unmetAtEnd = 0;
    let availabilityAtEnd = 1;
    const { snapshot } = runToCompletion(world, scenario, (elapsed) => {
      const network = world.utilityNetwork;
      const supply = network.supplyOf(ELECTRICITY);
      const buildings = network.allBuildings();
      const nonOperational = buildings.filter(
        (building) => !building.operational
      ).length;
      if (supply !== null) {
        minAvailability = Math.min(minAvailability, supply.availability);
      }
      maxNonOperational = Math.max(maxNonOperational, nonOperational);
      if (elapsed === 50) {
        nonOperationalAtRestore = nonOperational;
      }
      if (elapsed === scenario.tickBudget && supply !== null) {
        operationalAtEnd = buildings.filter((b) => b.operational).length;
        unmetAtEnd = supply.unmetDemand;
        availabilityAtEnd = supply.availability;
      }
    });

    expect(snapshot.status).toBe("completed");
    // The outage is real leverage: availability collapsed, whole units of
    // demand went unmet, and buildings flipped non-operational...
    expect(minAvailability).toBeLessThan(0.5);
    expect(unmetAtEnd).toBeGreaterThan(0);
    expect(maxNonOperational).toBeGreaterThan(0);
    expect(nonOperationalAtRestore).toBeGreaterThan(0);
    // ...and restoring the supply brought the grid back: once the crews'
    // recovery window ran, buildings operate on supplied power again.
    expect(availabilityAtEnd).toBeGreaterThan(minAvailability);
    expect(operationalAtEnd).toBeGreaterThan(0);
  });
});

describe("Garbage Crisis", () => {
  it("drags city cleanliness down with refuse and back up after cleanup", () => {
    const world = makeWorld();
    const scenario = requireScenario("garbage-crisis");
    let minCleanliness = 100;
    let cleanlinessAtEnd = 0;
    const { snapshot } = runToCompletion(world, scenario, (elapsed) => {
      const cleanliness = world.cleanlinessSystem.cityCleanliness();
      minCleanliness = Math.min(minCleanliness, cleanliness);
      if (elapsed === scenario.tickBudget) {
        cleanlinessAtEnd = cleanliness;
      }
    });

    expect(snapshot.status).toBe("completed");
    // Deposits decay the districts hard enough to be unmistakable...
    expect(minCleanliness).toBeLessThan(60);
    // ...and withdrawing the load restarts recovery within the same run.
    expect(cleanlinessAtEnd).toBeGreaterThan(minCleanliness + 5);
    const texts = snapshot.observations.map((observation) => observation.text);
    expect(texts.some((text) => text.includes("Collection crews arrive"))).toBe(
      true
    );
  });
});

describe("Economic Circulation", () => {
  it("observes workers, shuttles, and supply moving through one work slice", () => {
    const world = makeWorld();
    const scenario = requireScenario("economic-circulation");
    let shuttleDistance = 0;
    let maxWalking = 0;
    const { snapshot } = runToCompletion(world, scenario, () => {
      const shuttle = world.vehicleSystem.vehicleOf("vehicle-delivery");
      if (shuttle !== null) {
        shuttleDistance += Math.hypot(
          shuttle.position.x - shuttle.previousPosition.x,
          shuttle.position.z - shuttle.previousPosition.z
        );
      }
      for (const citizen of world.populationSim.citizens) {
        const intent = world.populationSim.intentOf(citizen.id);
        if (intent !== null && intent.state === "walking") {
          maxWalking += 1;
        }
      }
    });

    expect(snapshot.status).toBe("completed");
    expect(snapshot.observations[0]?.text).toContain("workplace assignments");
    // The delivery shuttle really drove its leg, and residents really moved.
    expect(shuttleDistance).toBeGreaterThan(0);
    expect(maxWalking).toBeGreaterThan(0);
  });
});

describe("Nightfall", () => {
  it("fades congestion and closes commerce as the evening runs out", () => {
    const world = makeWorld();
    const scenario = requireScenario("nightfall");
    let earlyMax = 0;
    let lateMax = 0;
    let rushAtOpen = false;
    const { snapshot } = runToCompletion(world, scenario, (elapsed) => {
      const traffic = world.trafficSystem.getCityTraffic();
      // First and last half-hour of the six-hour run (0.05 h per tick).
      if (elapsed <= 10) {
        earlyMax = Math.max(earlyMax, traffic.averageCongestion);
        if (elapsed === 1) {
          rushAtOpen = traffic.isRushHour;
        }
      }
      if (elapsed >= 110) {
        lateMax = Math.max(lateMax, traffic.averageCongestion);
      }
    });

    expect(snapshot.status).toBe("completed");
    expect(rushAtOpen).toBe(true);
    // The evening window's demand was on the grid at the open and gone by
    // the late hours: congestion faded on the genuine traffic reads.
    expect(earlyMax).toBeGreaterThan(lateMax);
    const texts = snapshot.observations.map((observation) => observation.text);
    expect(
      texts.some((text) => text.includes("commuter window has closed"))
    ).toBe(true);
    expect(texts.some((text) => text.includes("Nightfall complete"))).toBe(
      true
    );
  });
});

describe("Population Stress Test", () => {
  it("measures dedicated cities at ascending populations", () => {
    const world = makeWorld();
    const scenario = requireScenario("population-stress");
    const { snapshot } = runToCompletion(world, scenario);

    expect(snapshot.status).toBe("completed");
    // Header, one measured line per ladder rung, and the closing note.
    expect(snapshot.observations.length).toBeGreaterThanOrEqual(6);
    const rungLines = snapshot.observations.filter((observation) =>
      /residents across \d+ buildings/.test(observation.text)
    );
    expect(rungLines).toHaveLength(4);
    for (const line of rungLines) {
      expect(line.text).toContain("ms");
      expect(line.text).toContain("ticks/s");
    }
  });
});

describe("ScenarioRunner lifecycle", () => {
  it("stops stepping the world after destroy(), even when the clock ticks", () => {
    const world = makeWorld(20);
    const runner = new ScenarioRunner(world);
    runner.start(requireScenario("rush-hour"));
    for (let i = 0; i < 5; i += 1) {
      world.clock.tick();
    }
    expect(runner.status).toBe("running");
    const observed = runner.observations.length;
    expect(observed).toBeGreaterThan(0);

    runner.destroy();
    const positions = citizenPositions(world);
    for (let i = 0; i < 3; i += 1) {
      world.clock.tick();
    }
    expect(runner.status).toBe("idle");
    expect(runner.observations.length).toBe(observed);
    expect(citizenPositions(world)).toEqual(positions);
  });

  it("freezes the timeline and the world after stop() mid-run", () => {
    const world = makeWorld(20);
    const runner = new ScenarioRunner(world);
    const scenario = requireScenario("supply-shortage");
    runner.start(scenario);
    for (let i = 0; i < 5; i += 1) {
      world.clock.tick();
    }
    runner.stop();
    const observed = runner.observations.length;
    const positions = citizenPositions(world);
    for (let i = 0; i < 3; i += 1) {
      world.clock.tick();
    }
    expect(runner.status).toBe("idle");
    expect(runner.observations.length).toBe(observed);
    expect(citizenPositions(world)).toEqual(positions);
  });

  it("records the same timeline twice for the same seeded world", () => {
    const first = makeWorld();
    const second = makeWorld();
    const scenario = requireScenario("rush-hour");
    const firstRun = runToCompletion(first, scenario);
    const secondRun = runToCompletion(second, scenario);

    expect(firstRun.snapshot.observations).toEqual(
      secondRun.snapshot.observations
    );
    expect(firstRun.snapshot.status).toBe(secondRun.snapshot.status);
  });
});

describe("scenario panel model", () => {
  it("renders the catalog idle, running, and completed states purely", () => {
    const idle = buildScenarioPanel(SCENARIOS, {
      status: "idle",
      scenarioId: null,
      hour: 0,
      tick: 0,
      observations: [],
    });
    expect(idle.cards).toHaveLength(8);
    expect(idle.statusLine).toContain("Pick a scenario");
    expect(idle.timeline).toEqual([]);

    const running = buildScenarioPanel(SCENARIOS, {
      status: "running",
      scenarioId: "rush-hour",
      hour: 7.5,
      tick: 42,
      observations: [
        { tick: 1, hour: 7.5, text: "rush window active" },
        { tick: 2, hour: 7.52, text: "still rising" },
      ],
    });
    expect(running.statusLine).toContain("Rush Hour");
    expect(running.statusLine).toContain("07:30");
    expect(running.cards.find((card) => card.id === "rush-hour")?.running).toBe(
      true
    );
    expect(running.timeline[0]).toEqual({
      hourLabel: "07:30",
      text: "rush window active",
    });

    const completed = buildScenarioPanel(SCENARIOS, {
      status: "completed",
      scenarioId: "nightfall",
      hour: 23.5,
      tick: 301,
      observations: [],
    });
    expect(completed.statusLine).toContain("Nightfall");
    expect(completed.statusLine).toContain("completed");
  });
});
