import { beforeAll, describe, expect, it } from "vitest";
import { arch, cpus, platform, totalmem } from "node:os";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import {
  DEFAULT_SCALE_SEED,
  PopulationSim,
  createScaleCityWorld,
} from "../../src/sim/population.js";
import { createLiveWorld } from "../../src/sim/live-world.js";

/** Simulated seconds per tick for the ungated core harness below; the
 * assembled live-world harness steps with the world's own tick interval. */
const DT = 0.1;

/** Untimed ticks that absorb JIT warm-up before the measured window. */
const WARMUP_TICKS = 100;

/** Measured ticks per window: 90 simulated seconds at DT. */
const MEASURED_TICKS = 900;

/**
 * Populations under measurement: 120 covers §15's "100+ inhabitants" baseline
 * and 500/1,000 are the scale targets themselves. All three run through the
 * same seeded generator so only population varies between windows.
 */
const POPULATIONS = [120, 500, 1_000] as const;

/** One frame of a 60 fps budget; each result is logged against this share. */
const FRAME_BUDGET_MS = 16.7;

/** Fixed benchmark camera at the world centre, where every band is fed. */
const CAMERA_POSITION = { x: 0, y: 0, z: 0 };

/** Hour fed to the traffic system every tick: noon, fixed for comparability. */
const HOUR_OF_DAY = 12;

/** A citizen counts as moved when it ends further than this from its spawn. */
const MOVED_DISTANCE = 1;

/** Generous per-tick ceiling so slow CI hardware cannot flake the suite. */
const MS_PER_TICK_CEILING = 25;

interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface Located {
  readonly position: Vec3;
}

/** Positions captured before any stepping, for the movers count. */
function spawnPositions(citizens: ReadonlyArray<Located>): Vec3[] {
  return citizens.map((citizen) => ({ ...citizen.position }));
}

/** Citizens whose position changed by more than MOVED_DISTANCE. */
function countMovers(
  citizens: ReadonlyArray<Located>,
  start: readonly Vec3[]
): number {
  let movers = 0;
  citizens.forEach((citizen, index) => {
    const from = start[index] as Vec3;
    const moved = Math.hypot(
      citizen.position.x - from.x,
      citizen.position.z - from.z
    );
    if (moved > MOVED_DISTANCE) {
      movers += 1;
    }
  });
  return movers;
}

/** Journeys currently held in the per-citizen bounded decision journals. */
function countJourneys(
  citizens: ReadonlyArray<{ id: string }>,
  journeysOf: (citizenId: string) => readonly unknown[]
): number {
  let journeys = 0;
  for (const citizen of citizens) {
    journeys += journeysOf(citizen.id).length;
  }
  return journeys;
}

describe("M7.3 performance benchmark (measurement-only)", () => {
  beforeAll(() => {
    // Environment facts travel with the numbers: the audit report quotes
    // these lines verbatim so results are never read off an unknown machine.
    const cores = cpus();
    console.info(
      `[m7.3] env: node ${process.version}, ${platform()} ${arch()}, ` +
        `${String(cores.length)} CPUs (${cores[0]?.model.trim() ?? "unknown"}), ` +
        `${(totalmem() / 1024 ** 3).toFixed(1)} GiB RAM`
    );
  });

  for (const population of POPULATIONS) {
    it(`measures sim-core and full live-world tick cost at pop ${population}`, () => {
      // Harness A — the ungated PopulationSim core: pure simulation cost
      // with every citizen stepping every tick, no adaptive deferral.
      clearPathCache();
      const coreWorld = createScaleCityWorld({
        seed: DEFAULT_SCALE_SEED,
        population,
      });
      const coreSim = new PopulationSim(coreWorld);
      const coreSpawn = spawnPositions(coreWorld.citizens);
      for (let tick = 0; tick < WARMUP_TICKS; tick += 1) {
        coreSim.step(DT, tick);
      }
      const coreStartedAt = performance.now();
      for (
        let tick = WARMUP_TICKS;
        tick < WARMUP_TICKS + MEASURED_TICKS;
        tick += 1
      ) {
        coreSim.step(DT, tick);
      }
      const coreElapsedMs = performance.now() - coreStartedAt;
      const coreMovers = countMovers(coreWorld.citizens, coreSpawn);
      const coreJourneys = countJourneys(coreWorld.citizens, (citizenId) =>
        coreSim.journeysOf(citizenId)
      );
      const coreMsPerTick = coreElapsedMs / MEASURED_TICKS;
      console.info(
        `[m7.3] pop ${String(population)} · ` +
          `${String(coreWorld.buildings.length)} buildings · ` +
          `sim core (ungated): ${String(MEASURED_TICKS)} ticks in ` +
          `${coreElapsedMs.toFixed(1)} ms = ${coreMsPerTick.toFixed(3)} ms/tick ` +
          `(${((coreMsPerTick / FRAME_BUDGET_MS) * 100).toFixed(1)}% of a ` +
          `${String(FRAME_BUDGET_MS)} ms frame) · ${String(coreMovers)} movers ` +
          `· ${String(coreJourneys)} journeys journaled`
      );

      // Harness B — the assembled live world: the exact stepTick sequence
      // the app runs every frame (population stepping behind the distance
      // bands, traffic hour feed, vehicles, transit, cleanliness, utilities).
      clearPathCache();
      const live = createLiveWorld({
        seed: DEFAULT_SCALE_SEED,
        population,
      });
      const liveSpawn = spawnPositions(live.scaleWorld.citizens);
      const deferredBeforeWindow = live.populationSim.skippedUpdates;
      for (let tick = 0; tick < WARMUP_TICKS; tick += 1) {
        live.stepTick(tick, HOUR_OF_DAY, CAMERA_POSITION);
      }
      const deferredAtWindow = live.populationSim.skippedUpdates;
      const liveStartedAt = performance.now();
      for (
        let tick = WARMUP_TICKS;
        tick < WARMUP_TICKS + MEASURED_TICKS;
        tick += 1
      ) {
        live.stepTick(tick, HOUR_OF_DAY, CAMERA_POSITION);
      }
      const liveElapsedMs = performance.now() - liveStartedAt;
      const liveMovers = countMovers(live.scaleWorld.citizens, liveSpawn);
      const liveJourneys = countJourneys(live.scaleWorld.citizens, (id) =>
        live.populationSim.journeysOf(id)
      );
      const deferredInWindow =
        live.populationSim.skippedUpdates - deferredBeforeWindow;
      const liveMsPerTick = liveElapsedMs / MEASURED_TICKS;
      console.info(
        `[m7.3] pop ${String(population)} · live world full tick: ` +
          `${String(MEASURED_TICKS)} ticks in ${liveElapsedMs.toFixed(1)} ms = ` +
          `${liveMsPerTick.toFixed(3)} ms/tick ` +
          `(${((liveMsPerTick / FRAME_BUDGET_MS) * 100).toFixed(1)}% of a ` +
          `${String(FRAME_BUDGET_MS)} ms frame) · ${String(liveMovers)} movers ` +
          `· ${String(liveJourneys)} journeys journaled · ` +
          `${String(deferredInWindow)} agent-steps deferred by the bands`
      );

      // Sanity only, never tight timings: every configuration stays orders
      // of magnitude inside real time, and each window was genuinely alive —
      // decisions were committed and citizens actually walked.
      expect(coreMsPerTick).toBeLessThan(MS_PER_TICK_CEILING);
      expect(liveMsPerTick).toBeLessThan(MS_PER_TICK_CEILING);
      expect(coreJourneys).toBeGreaterThan(0);
      expect(liveJourneys).toBeGreaterThan(0);
      expect(coreMovers).toBeGreaterThan(0);
      expect(liveMovers).toBeGreaterThan(0);
    }, 180_000);
  }
});
