import type { LiveWorld } from "../sim/live-world.js";
import { everyNTicks } from "./schedule.js";
import type { Scenario } from "./types.js";

/** A working morning: the crisis unfolds in daylight. */
const START_HOUR = 9;

// Sixty simulated seconds: thirty of accumulating filth, thirty of recovery.
const TICK_BUDGET = 120;

/** Ticks between readings, and the tick the collection crews clear out. */
const SAMPLE_INTERVAL_TICKS = 10;
const CLEANUP_AT_TICK = 60;

/** Units dumped into every container when the crisis opens. Scaled so a
 * regional world's small outlying districts still register visible decay:
 * the citywide metric averages every district, and sparse outskirts carry
 * few containers per district. */
const DEPOSIT_UNITS_PER_CONTAINER = 3;

/** The district carrying the least cleanliness right now. */
function worstDistrict(
  world: LiveWorld
): { id: string; cleanliness: number; wasteHeld: number } | null {
  let worst: { id: string; cleanliness: number; wasteHeld: number } | null =
    null;
  for (const districtId of world.cleanlinessSystem.listDistrictIds()) {
    const district = world.cleanlinessSystem.districtOf(districtId);
    if (district === null) {
      continue;
    }
    if (worst === null || district.cleanliness < worst.cleanliness) {
      worst = {
        id: district.districtId,
        cleanliness: district.cleanliness,
        wasteHeld: district.wasteHeld,
      };
    }
  }
  return worst;
}

/** Waste units currently held across every registered container. */
function totalWasteHeld(world: LiveWorld): number {
  let total = 0;
  for (const storageId of world.wasteStorageSystem.listBuildingStorageIds()) {
    total += world.wasteStorageSystem.storageOf(storageId)?.total ?? 0;
  }
  return total;
}

/**
 * Garbage Crisis: dumps refuse into every registered container on the real
 * waste-storage system, then lets the cleanliness system live through it —
 * districts decay while their containers hold garbage, the citywide metric
 * slides — and calls collection crews in at the midpoint to withdraw the
 * load, exactly as the collection system would, so recovery is measured too.
 */
export const garbageCrisis: Scenario = {
  id: "garbage-crisis",
  title: "Garbage Crisis",
  capability:
    "Fill every bin and watch the environmental cleanliness metric collapse " +
    "district by district, then see streets recover once collection withdraws " +
    "the load — all read from the live storage and cleanliness systems.",
  startHour: START_HOUR,
  tickBudget: TICK_BUDGET,

  setup(context) {
    for (const storageId of context.world.wasteStorageSystem.listBuildingStorageIds()) {
      context.world.wasteStorageSystem.deposit(
        storageId,
        DEPOSIT_UNITS_PER_CONTAINER
      );
    }
  },

  observe(context) {
    const { world } = context;
    const lines: string[] = [];
    const elapsed = context.elapsedTicks;
    const cleanliness = world.cleanlinessSystem.cityCleanliness();
    const worst = worstDistrict(world);

    if (elapsed === 0) {
      const containers =
        world.wasteStorageSystem.listBuildingStorageIds().length;
      lines.push(
        `Refuse dumped into every container — ${String(
          totalWasteHeld(world)
        )} units across ${String(containers)} storages; cleanliness begins to ` +
          `decay at ${cleanliness.toFixed(1)}/100.`
      );
    }
    if (
      everyNTicks(context, SAMPLE_INTERVAL_TICKS) &&
      elapsed < CLEANUP_AT_TICK
    ) {
      lines.push(
        `Filth accumulates — city cleanliness ${cleanliness.toFixed(1)}/100` +
          (worst === null
            ? "."
            : `; worst district "${worst.id.replaceAll("-", " ")}" at ` +
              `${worst.cleanliness.toFixed(1)} holding ${String(worst.wasteHeld)} units.`)
      );
    }
    if (elapsed === CLEANUP_AT_TICK) {
      for (const storageId of world.wasteStorageSystem.listBuildingStorageIds()) {
        const held = world.wasteStorageSystem.storageOf(storageId)?.total ?? 0;
        if (held > 0) {
          world.wasteStorageSystem.withdraw(storageId, held);
        }
      }
      lines.push(
        "Collection crews arrive and withdraw the whole load — empty containers " +
          "start recovering on the next advances."
      );
    }
    if (
      everyNTicks(context, SAMPLE_INTERVAL_TICKS) &&
      elapsed > CLEANUP_AT_TICK &&
      elapsed < TICK_BUDGET
    ) {
      lines.push(
        `Recovery — city cleanliness climbing back to ${cleanliness.toFixed(1)}/100` +
          (worst === null
            ? "."
            : `; worst district "${worst.id.replaceAll("-", " ")}" at ${worst.cleanliness.toFixed(1)}.`)
      );
    }
    if (elapsed === TICK_BUDGET) {
      lines.push(
        `The cleanup holds: city cleanliness stands at ${cleanliness.toFixed(1)}/100 ` +
          `with every container empty again.`
      );
    }
    return lines;
  },
};
