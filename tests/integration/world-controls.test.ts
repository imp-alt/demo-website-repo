import { beforeEach, describe, expect, it } from "vitest";
import { normalizeHour } from "../../src/world/districts/activity.js";
import { FixedTickClock, makeTickRate } from "../../src/sim/clock/index.js";
import { createLiveWorld, type LiveWorld } from "../../src/sim/live-world.js";
import { CitySimulation } from "../../src/sim/city/index.js";
import { clear, load, save } from "../../src/persist/localstorage.js";
import { encodeURL, parseURL } from "../../src/persist/urlstate.js";
import { buildWorldSnapshot } from "../../src/ui/persistence/index.js";
import {
  liveWorldSnapshot,
  resetPathCache,
  stepLiveTick,
  CAMERA,
} from "./fixtures.js";

beforeEach(() => {
  resetPathCache();
  clear();
});

describe("time stays consistent", () => {
  it("the fixed clock fires exactly the ticks the fed time accounts for", () => {
    const rate = makeTickRate(10);
    const clock = new FixedTickClock(rate);
    let fired = 0;
    clock.onTick(() => {
      fired += 1;
    });

    clock.resume();
    // Five whole seconds at 10 Hz: exactly fifty ticks, no more, no less.
    expect(clock.update(5)).toBe(50);
    expect(fired).toBe(50);
    expect(clock.currentTick).toBe(50);

    // Sub-tick time accumulates without firing early…
    expect(clock.update(0.05)).toBe(0);
    expect(fired).toBe(50);
    // …and fires exactly once when it crosses the boundary.
    expect(clock.update(0.06)).toBe(1);
    expect(fired).toBe(51);
  });

  it("the city simulation's clock advances by the fed dt and wraps a full day", () => {
    const sim = new CitySimulation({
      seed: 5,
      population: 4,
      secondsPerDay: 600,
      startHour: 8,
    });

    for (let tick = 1; tick <= 6000; tick += 1) {
      sim.update(0.1);
      if (tick <= 100) {
        expect(sim.time).toBeCloseTo(tick * 0.1, 9);
        // The hour of day always matches the seeded day-length formula.
        expect(sim.timeOfDay).toBe(normalizeHour(8 + (sim.time / 600) * 24));
      }
    }

    // A whole simulated day later, the hour is exactly where it started.
    expect(sim.time).toBeCloseTo(600, 6);
    expect(sim.timeOfDay).toBeCloseTo(8, 6);
  });
});

describe("pause and resume hold the world still", () => {
  /** Assembles a small live world driven one clock tick per step. */
  function pausedCapableWorld(): { world: LiveWorld; clock: FixedTickClock } {
    const world = createLiveWorld({ seed: 909, population: 20 });
    const clock = new FixedTickClock(makeTickRate(10));
    clock.onTick((tick) => {
      stepLiveTick(world, tick, tick * world.tickSeconds);
    });
    return { world, clock };
  }

  it("a paused clock fires no ticks while time is fed, and stepping still works", () => {
    const { world, clock } = pausedCapableWorld();
    const before = liveWorldSnapshot(world);

    // Fresh clocks start paused: feeding ten simulated seconds changes
    // nothing in the world behind them.
    expect(clock.state).toBe("paused");
    expect(clock.update(10)).toBe(0);
    expect(liveWorldSnapshot(world)).toEqual(before);

    // Single-step advances exactly one tick even while paused.
    clock.step();
    expect(clock.currentTick).toBe(1);
    expect(liveWorldSnapshot(world)).not.toEqual(before);

    // Resuming lets fed time drive the world again at the configured rate.
    clock.resume();
    expect(clock.update(0.5)).toBe(5);
    expect(clock.currentTick).toBe(6);
    expect(liveWorldSnapshot(world)).not.toEqual(before);
  });

  it("resume continues the same run from where the pause froze it", () => {
    const { world, clock } = pausedCapableWorld();
    clock.resume();
    clock.update(1); // ten ticks of real running.
    const frozen = liveWorldSnapshot(world);

    clock.pause();
    clock.update(30); // thirty seconds of fed time during the pause.
    expect(liveWorldSnapshot(world)).toEqual(frozen);

    clock.resume();
    clock.update(1); // another ten ticks after the pause.
    expect(liveWorldSnapshot(world)).not.toEqual(frozen);
    expect(clock.currentTick).toBe(20);
  });
});

describe("save and load bring the world back", () => {
  it("a saved live world reloads and keeps evolving identically", () => {
    const SEED = 77;
    const POPULATION = 12;
    const TOTAL_TICKS = 60;
    const SAVED_AT_TICK = 25;

    const world = createLiveWorld({ seed: SEED, population: POPULATION });
    for (let tick = 0; tick < SAVED_AT_TICK; tick += 1) {
      stepLiveTick(world, tick, tick * world.tickSeconds);
    }

    // Snapshot the running world the way the persistence panel does, then
    // store and reload it through the real localStorage surface.
    const snapshot = buildWorldSnapshot({
      seed: world.scaleWorld.seed,
      cameraPosition: { ...CAMERA },
      cameraTarget: { x: 0, y: 0, z: 0 },
      config: { seed: SEED, speed: 1, paused: false },
      buildings: world.scaleWorld.buildings,
      citizens: world.scaleWorld.citizens,
      navGraph: world.scaleWorld.navGraph,
    });
    expect(save(snapshot)).toBe(true);
    const restored = load();
    expect(restored).not.toBeNull();
    expect(restored?.version).toBe(snapshot.version);
    expect(restored?.seed).toBe(SEED);
    expect(restored?.citizens).toHaveLength(POPULATION);
    expect(restored?.buildings).toHaveLength(snapshot.buildings.length);
    expect(restored?.config).toEqual({ seed: SEED, speed: 1, paused: false });

    // Rebuild a world from the restored seed and population, keep both
    // worlds ticking with identical inputs, and require the restored city
    // to evolve exactly like the one that was saved.
    const rebuilt = createLiveWorld({
      seed: restored!.seed,
      population: restored!.citizens.length,
    });
    for (let tick = 0; tick < TOTAL_TICKS; tick += 1) {
      if (tick >= SAVED_AT_TICK) {
        stepLiveTick(world, tick, tick * world.tickSeconds);
      }
      stepLiveTick(rebuilt, tick, tick * rebuilt.tickSeconds);
    }
    expect(liveWorldSnapshot(rebuilt)).toEqual(liveWorldSnapshot(world));
  });

  it("the address bar round-trips the restored world's seed and population", () => {
    const query = encodeURL({
      seed: 1234,
      population: 30,
      cameraPosition: { x: 1, y: 2, z: 3 },
      cameraTarget: { x: 4, y: 5, z: 6 },
      speed: 2,
      paused: true,
    });
    const parsed = parseURL(`?${query}`);
    expect(parsed.seed).toBe(1234);
    expect(parsed.population).toBe(30);
    expect(parsed.speed).toBe(2);
    expect(parsed.paused).toBe(true);
    expect(parsed.cameraPosition).toEqual({ x: 1, y: 2, z: 3 });
    expect(parsed.cameraTarget).toEqual({ x: 4, y: 5, z: 6 });

    // A regenerated world from the parsed URL carries the same identity the
    // share link promised.
    const regenerated = createLiveWorld({
      seed: parsed.seed ?? 0,
      population: parsed.population ?? 0,
    });
    expect(regenerated.scaleWorld.citizens).toHaveLength(30);
  });
});

describe("determinism across full runs", () => {
  it("two same-seed live worlds evolve identically, systems included", () => {
    const TICKS = 400;
    const first = createLiveWorld({ seed: 4242, population: 40 });
    const second = createLiveWorld({ seed: 4242, population: 40 });
    const spawnPositions = first.populationSim.citizens.map((citizen) => ({
      ...citizen.position,
    }));
    const vehicleStart = {
      ...first.vehicleSystem.vehicleOf("vehicle-delivery")!.position,
    };

    for (let tick = 0; tick < TICKS; tick += 1) {
      stepLiveTick(first, tick, tick * first.tickSeconds);
      stepLiveTick(second, tick, tick * second.tickSeconds);
    }

    // Citizens, shuttles, buses, cleanliness, utilities, and waste state all
    // match field-for-field after the full run.
    expect(liveWorldSnapshot(second)).toEqual(liveWorldSnapshot(first));

    // The run was not vacuous: residents genuinely walked away from spawn.
    const movers = first.populationSim.citizens.filter((citizen, index) => {
      const spawn = spawnPositions[index];
      return (
        citizen.position.x !== spawn.x ||
        citizen.position.z !== spawn.z ||
        citizen.position.y !== spawn.y
      );
    });
    expect(movers.length).toBeGreaterThan(0);
    // And the delivery shuttle genuinely drove off from its start.
    expect(
      first.vehicleSystem.vehicleOf("vehicle-delivery")?.position
    ).not.toEqual(vehicleStart);
  }, 120_000);

  it("two same-seed city simulations evolve identically decision for decision", () => {
    const advance = (sim: CitySimulation): void => {
      for (let i = 0; i < 6000; i += 1) {
        sim.update(0.1);
      }
    };
    const snapshotOf = (sim: CitySimulation): unknown => ({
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
    });

    const first = new CitySimulation({ seed: 7, population: 24 });
    const second = new CitySimulation({ seed: 7, population: 24 });
    advance(first);
    advance(second);
    expect(snapshotOf(second)).toEqual(snapshotOf(first));
  }, 120_000);
});
