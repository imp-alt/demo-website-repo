import { describe, it, expect } from "vitest";
import { CitySimulation } from "../../../src/sim/city/index.js";
import { AdaptiveUpdatePolicy } from "../../../src/sim/adaptive/index.js";
import { DEFAULT_NEED_CONFIG } from "../../../src/sim/needs/index.js";

/** Tick duration used to drive the simulation headlessly, in seconds. */
const DT = 0.1;

/** Plain-data snapshot of everything the loop exposes, for deep comparison. */
function snapshotOf(sim: CitySimulation): unknown {
  return {
    time: sim.time,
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

describe("CitySimulation adaptive cadence seam", () => {
  it("keeps full-cadence behaviour byte-for-byte when the gate allows everyone", () => {
    const plain = new CitySimulation();
    const gated = new CitySimulation({ updateGate: () => true });

    for (let i = 0; i < 600; i += 1) {
      plain.update(DT);
      gated.update(DT);
    }

    expect(snapshotOf(gated)).toEqual(snapshotOf(plain));
    expect(gated.skippedUpdates).toBe(0);
  }, 60_000);

  it("flushes deferred seconds when a gated citizen becomes due again", () => {
    const blockedIds = new Set<string>();
    const gated = new CitySimulation({
      updateGate: (citizenId) => !blockedIds.has(citizenId),
    });
    for (const citizen of gated.citizens) {
      blockedIds.add(citizen.id);
    }
    const control = new CitySimulation();

    // Everyone blocked: not one citizen step runs, yet the clock advances.
    for (let i = 0; i < 50; i += 1) {
      gated.update(DT);
      control.update(DT);
    }
    expect(gated.skippedUpdates).toBe(50 * gated.citizens.length);
    expect(gated.time).toBeCloseTo(50 * DT, 9);
    for (const state of gated.getCitizenStates()) {
      expect(state.citizen.needs.leisure).toBe(0);
    }

    // Release one citizen: its five deferred seconds flush alongside the
    // current tick, so its needs match a citizen who accumulated the same
    // 5.1 simulated seconds one tick at a time — time was never lost.
    const released = gated.citizens[0];
    blockedIds.delete(released.id);
    gated.update(DT);
    control.update(DT);

    const after = gated
      .getCitizenStates()
      .find((state) => state.citizen.id === released.id)!;
    for (const key of Object.keys(DEFAULT_NEED_CONFIG)) {
      const need = key as keyof typeof DEFAULT_NEED_CONFIG;
      expect(after.citizen.needs[need]).toBeCloseTo(
        control.citizens[0].needs[need],
        10
      );
    }
    // And only the released citizen ran: the rest deferred one more tick.
    expect(gated.skippedUpdates).toBe(
      50 * gated.citizens.length + (gated.citizens.length - 1)
    );
  }, 60_000);

  it("reduces updates for distant citizens through the adaptive policy", () => {
    const policy = new AdaptiveUpdatePolicy();
    const TICKS = 200; // A multiple of the widest band interval (4).
    const sim = new CitySimulation({
      updateGate: (citizenId, tick) => policy.shouldRun(citizenId, tick),
    });

    // Half the population stands next to the focus point, half far beyond
    // every band; refresh distances like the main loop does.
    const distances = new Map<string, number>();
    let nearCount = 0;
    sim.citizens.forEach((citizen, index) => {
      const near = index % 2 === 0;
      if (near) {
        nearCount += 1;
      }
      distances.set(citizen.id, near ? 5 : 500);
    });
    const farCount = sim.citizens.length - nearCount;
    policy.setDistances(distances);

    for (let i = 0; i < TICKS; i += 1) {
      sim.update(DT);
    }

    // Exact accounting: near citizens run every tick; far citizens run on
    // their single phase residue mod 4, so over 200 consecutive ticks each
    // runs exactly 50 times and defers exactly 150.
    expect(sim.skippedUpdates).toBe(farCount * (TICKS - TICKS / 4));
    expect(nearCount + farCount).toBe(sim.citizens.length);
    // The city kept advancing while running at reduced cadence.
    expect(sim.time).toBeCloseTo(TICKS * DT, 9);
  }, 60_000);

  it("evolves identically twice under the same gate and distance feed", () => {
    const runGated = (): unknown => {
      const policy = new AdaptiveUpdatePolicy({ salt: "determinism" });
      const sim = new CitySimulation({
        updateGate: (citizenId, tick) => policy.shouldRun(citizenId, tick),
      });
      const distances = new Map<string, number>();
      sim.citizens.forEach((citizen, index) => {
        distances.set(
          citizen.id,
          index % 3 === 0 ? 10 : index % 3 === 1 ? 90 : 400
        );
      });
      for (let i = 0; i < 300; i += 1) {
        if (i % 5 === 0) {
          policy.setDistances(distances);
        }
        sim.update(DT);
      }
      return snapshotOf(sim);
    };

    expect(runGated()).toEqual(runGated());
  }, 120_000);
});
