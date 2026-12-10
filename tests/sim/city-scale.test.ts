import { describe, it, expect } from "vitest";
import { CitySimulation } from "../../src/sim/city/index.js";

/** Tick duration used to drive the simulation headlessly, in seconds. */
const DT = 0.1;

/** Advances a simulation by whole seconds of simulated time. */
function advance(sim: CitySimulation, seconds: number): void {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i += 1) {
    sim.update(DT);
  }
}

/** Plain-data snapshot of everything the loop exposes, for deep comparison. */
function snapshotOf(sim: CitySimulation): unknown {
  return {
    time: sim.time,
    timeOfDay: sim.timeOfDay,
    stats: sim.getDecisionStats(),
    citizens: sim.getCitizenStates().map((state) => ({
      id: state.citizen.id,
      phase: state.phase,
      activityId: state.activityId,
      destinationId: state.destinationId,
      position: state.citizen.position,
      needs: state.citizen.needs,
      money: state.citizen.money,
    })),
    occupancy: sim.occupancy.getHistory(),
  };
}

describe("city simulation at scale", () => {
  it("assembles dozens of buildings and 100+ citizens with housing", () => {
    const sim = new CitySimulation();

    // "Dozens of buildings": at least two dozen placements became entities.
    expect(sim.cityBuildings.length).toBeGreaterThanOrEqual(24);
    // The scale target: 100+ genuinely present inhabitants.
    expect(sim.citizens.length).toBeGreaterThanOrEqual(100);

    // Housing covers the whole population — the city never caps below 100.
    const homes = sim.cityBuildings.filter(
      (building) => building.entity.type === "residential"
    );
    expect(homes.length).toBeGreaterThan(0);
    const housingCapacity = homes.reduce(
      (sum, home) => sum + home.entity.capacity,
      0
    );
    expect(housingCapacity).toBeGreaterThanOrEqual(sim.citizens.length);
    expect(
      sim.citizens.every((citizen) => citizen.homeBuildingId !== null)
    ).toBe(true);
  });

  it("houses the population for other seeds too", () => {
    for (const seed of [11, 2026]) {
      const sim = new CitySimulation({ seed });
      expect(sim.citizens.length).toBeGreaterThanOrEqual(100);
      const housingCapacity = sim.cityBuildings
        .filter((building) => building.entity.type === "residential")
        .reduce((sum, home) => sum + home.entity.capacity, 0);
      expect(housingCapacity).toBeGreaterThanOrEqual(sim.citizens.length);
    }

    // The seed flows through generation: different seeds build cities.
    const one = new CitySimulation({ seed: 11 });
    const two = new CitySimulation({ seed: 22 });
    const layoutOf = (sim: CitySimulation): string =>
      JSON.stringify(
        sim.cityBuildings.map((building) => [
          building.kind,
          building.entity.position.x,
          building.entity.position.z,
        ])
      );
    expect(layoutOf(two)).not.toEqual(layoutOf(one));
  });

  it("moves, decides, occupies, and relieves needs genuinely over time", () => {
    const sim = new CitySimulation();
    const startPosition = new Map(
      sim.citizens.map((citizen) => [
        citizen.id,
        { x: citizen.position.x, z: citizen.position.z },
      ])
    );

    // Sample needs every simulated second: a drop between samples can only
    // come from stay relief, so drops prove needs were actually relieved.
    let prevNeeds: Map<string, number> | null = null;
    let reliefEvents = 0;
    let maxNeedSeen = 0;
    for (let i = 0; i < 12000; i += 1) {
      sim.update(DT);
      if (i % 100 === 0) {
        const snapshot = new Map<string, number>();
        for (const state of sim.getCitizenStates()) {
          for (const [key, value] of Object.entries(state.citizen.needs)) {
            const id = `${state.citizen.id}:${key}`;
            snapshot.set(id, value);
            maxNeedSeen = Math.max(maxNeedSeen, value);
            const previous = prevNeeds?.get(id);
            if (previous !== undefined && previous - value >= 0.05) {
              reliefEvents += 1;
            }
          }
        }
        prevNeeds = snapshot;
      }
    }

    const states = sim.getCitizenStates();
    const stats = sim.getDecisionStats();

    // Citizens walked the graph, not scripted waypoints: most ended up
    // materially away from their spawn point.
    let movers = 0;
    for (const state of states) {
      const start = startPosition.get(state.citizen.id);
      expect(start).toBeDefined();
      const distance = Math.hypot(
        state.citizen.position.x - (start?.x ?? 0),
        state.citizen.position.z - (start?.z ?? 0)
      );
      if (distance > 2) {
        movers += 1;
      }
    }
    expect(movers).toBeGreaterThanOrEqual(Math.ceil(states.length * 0.6));

    // Utility-AI decisions happened, and they varied across activities.
    expect(stats.totalDecisions).toBeGreaterThan(50);
    const distinctActivities = Object.keys(stats.byActivity).length;
    expect(distinctActivities).toBeGreaterThanOrEqual(3);

    // Enter/exit buildings really happened: completed stays exist, the
    // occupancy history backs them, and open records match citizens whose
    // phase is "inside" right now — no leaked occupancy.
    expect(stats.staysCompleted).toBeGreaterThan(20);
    const history = sim.occupancy.getHistory();
    expect(history.length).toBeGreaterThanOrEqual(stats.staysCompleted);
    expect(history.some((record) => record.exitTime !== null)).toBe(true);
    const insideIds = new Set(
      states
        .filter((state) => state.phase === "inside")
        .map((state) => state.citizen.id)
    );
    const openRecords = history.filter((record) => record.exitTime === null);
    expect(openRecords.length).toBe(insideIds.size);
    for (const record of openRecords) {
      expect(insideIds.has(record.citizenId)).toBe(true);
    }

    // Needs accumulated to genuine urgency and stays relieved them.
    expect(maxNeedSeen).toBeGreaterThanOrEqual(0.3);
    expect(reliefEvents).toBeGreaterThan(10);
  }, 60_000);

  it("evolves identically twice from the same seed", () => {
    const first = new CitySimulation();
    const second = new CitySimulation();
    advance(first, 600);
    advance(second, 600);
    expect(snapshotOf(second)).toEqual(snapshotOf(first));
  }, 60_000);

  it("keeps the whole population far inside a real-time tick budget", () => {
    const sim = new CitySimulation();
    const SIMULATED_SECONDS = 600;
    const start = performance.now();
    advance(sim, SIMULATED_SECONDS);
    const elapsedMs = performance.now() - start;
    const msPerTick = elapsedMs / (SIMULATED_SECONDS / DT);
    // Recorded for the measurement note in docs/audits; the assertion below
    // is the enforceable part.
    console.info(
      `[city-scale] ${String(sim.citizens.length)} citizens: ` +
        `${msPerTick.toFixed(4)} ms/tick, ${elapsedMs.toFixed(0)} ms ` +
        `for ${String(SIMULATED_SECONDS)} simulated seconds`
    );

    // A 10 Hz tick grants 100 ms of wall clock. Requiring the full city to
    // simulate 600 seconds in under 30 s wall clock keeps >20x real-time
    // headroom on the measurement host and still passes on machines many
    // times slower — the margin absorbs slow CI hardware by design.
    expect(elapsedMs).toBeLessThan(30_000);
    // The budget run was not vacuous: the city was genuinely alive.
    expect(sim.getDecisionStats().totalDecisions).toBeGreaterThan(0);
  }, 120_000);
});
