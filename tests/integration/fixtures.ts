import type { Position } from "../../src/core/types/index.js";
import { ELECTRICITY, WATER } from "../../src/core/types/index.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import type { LiveWorld } from "../../src/sim/live-world.js";

/**
 * Shared headless fixtures for the integration suite: the path-cache reset
 * every test needs, a seeded live-world tick driver, a plain-data snapshot
 * for deep-equality comparison, and an in-memory localStorage stand-in for
 * the save/load scenarios (the test environment is node, with no DOM).
 */

/** Fresh navigation cache: a graph must never inherit a previous run's routes. */
export function resetPathCache(): void {
  clearPathCache();
}

/** Camera position fed to every step; the origin exercises all distance bands. */
export const CAMERA: Position = { x: 0, y: 0, z: 0 };

/** One simulated day in seconds, matching the demonstration scenarios' clock. */
const SECONDS_PER_DAY = 600;

/** Hour of day at simulated second `time`, derived the way the views derive it. */
export function hourOfDayAt(time: number): number {
  return (((8 + (time / SECONDS_PER_DAY) * 24) % 24) + 24) % 24;
}

/**
 * Steps a live world one tick the way a view would: the caller-supplied tick
 * number, the hour derived from elapsed simulated seconds, and a fixed
 * camera. Keeping the feed identical across runs is what makes two worlds
 * comparable tick-for-tick.
 */
export function stepLiveTick(
  world: LiveWorld,
  tick: number,
  time: number
): void {
  world.stepTick(tick, hourOfDayAt(time), CAMERA);
}

/** Observable simulation state of a live world, for deep-equality comparison. */
export function liveWorldSnapshot(world: LiveWorld): unknown {
  const storageTotals = [
    ...world.wasteStorageSystem.listBuildingStorageIds(),
    ...world.wasteStorageSystem.listPublicBinIds(),
  ].map((containerId) => {
    const container =
      world.wasteStorageSystem.storageOf(containerId) ??
      world.wasteStorageSystem.binOf(containerId);
    return { containerId, total: container?.total ?? 0 };
  });

  return {
    citizens: world.populationSim.citizens.map((citizen) => ({
      id: citizen.id,
      position: { ...citizen.position },
    })),
    vehicles: world.vehicleSystem.listVehicleIds().map((id) => {
      const vehicle = world.vehicleSystem.vehicleOf(id);
      return vehicle
        ? {
            id,
            position: { ...vehicle.position },
            state: vehicle.state,
          }
        : null;
    }),
    buses: world.transitSystem.listBusIds().map((id) => {
      const bus = world.transitSystem.busOf(id);
      return bus
        ? {
            id,
            position: { ...bus.position },
            targetStopId: bus.targetStopId,
            passengerIds: [...bus.passengerIds],
            state: bus.state,
          }
        : null;
    }),
    cleanliness: {
      city: world.cleanlinessSystem.cityCleanliness(),
      districts: world.cleanlinessSystem
        .listDistrictIds()
        .map((districtId) => world.cleanlinessSystem.districtOf(districtId)),
    },
    utilities: [ELECTRICITY, WATER].map((utilityId) =>
      world.utilityNetwork.supplyOf(utilityId)
    ),
    waste: storageTotals,
  };
}

/**
 * In-memory stand-in with the same surface src/persist relies on, installed
 * as the global `localStorage` so the save/load scenarios run headlessly.
 */
class MemoryStorage {
  private readonly entries = new Map<string, string>();

  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.entries.set(key, value);
  }

  removeItem(key: string): void {
    this.entries.delete(key);
  }
}

(globalThis as { localStorage?: unknown }).localStorage = new MemoryStorage();
