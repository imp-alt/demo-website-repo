import { ELECTRICITY } from "../core/types/index.js";
import type { ScenarioContext } from "./types.js";
import { everyNTicks } from "./schedule.js";
import type { Scenario } from "./types.js";

/** The work day's start: the grid is under full demand when this opens. */
const START_HOUR = 8;

// Forty simulated seconds: enough whole units are demanded during an outage
// for unmet backlog and non-operational buildings to become unmistakable.
const TICK_BUDGET = 400;

/** Ticks between metric readings, and the tick the crew restores supply. */
const SAMPLE_INTERVAL_TICKS = 50;
const RESTORE_AT_TICK = 250;

function gridLine(context: ScenarioContext): string {
  const network = context.world.utilityNetwork;
  const supply = network.supplyOf(ELECTRICITY);
  if (supply === null) {
    return "the utility network holds no electricity registrations";
  }
  const buildings = network.allBuildings();
  const nonOperational = buildings.filter(
    (building) => !building.operational
  ).length;
  return (
    `availability ${(supply.availability * 100).toFixed(0)}% ` +
    `(${supply.available.toFixed(1)} of ${supply.capacity.toFixed(1)} units/s), ` +
    `${String(supply.unmetDemand)} whole units of demand went unmet, ` +
    `${String(nonOperational)} of ${String(buildings.length)} buildings ` +
    `non-operational`
  );
}

/**
 * Supply Shortage: opens an electricity outage on the real utility network
 * and lives through its consequences — availability collapsing, whole-unit
 * demand piling up as unmet backlog, buildings flipping non-operational —
 * then has a crew restore the supply mid-run and watches the grid recover.
 * Every reading comes from the utility network's own state; the outage and
 * the restoration are its genuine levers.
 */
export const supplyShortage: Scenario = {
  id: "supply-shortage",
  title: "Supply Shortage",
  capability:
    "Cut the power and watch consequences propagate: availability collapses, " +
    "unmet demand accumulates, buildings go non-operational — then see the " +
    "grid recover once the supply is restored.",
  startHour: START_HOUR,
  tickBudget: TICK_BUDGET,

  setup(context) {
    context.world.utilityNetwork.triggerOutage(ELECTRICITY, context.nowSeconds);
  },

  observe(context) {
    const lines: string[] = [];
    const elapsed = context.elapsedTicks;

    if (elapsed === 0) {
      const supply = context.world.utilityNetwork.supplyOf(ELECTRICITY);
      lines.push(
        `Outage opened at full working demand — supply cut to ` +
          `${supply?.available.toFixed(1) ?? "0"} of ` +
          `${supply?.capacity.toFixed(1) ?? "?"} units/s across the grid.`
      );
    }
    if (
      everyNTicks(context, SAMPLE_INTERVAL_TICKS) &&
      elapsed < RESTORE_AT_TICK
    ) {
      lines.push(`Outage continues — ${gridLine(context)}.`);
    }
    if (elapsed === RESTORE_AT_TICK) {
      context.world.utilityNetwork.restoreSupply(
        ELECTRICITY,
        context.nowSeconds
      );
      lines.push(
        `Crew restored the supply — capacity re-energises the grid; buildings ` +
          `light up again as advances cover their demand.`
      );
    }
    if (
      everyNTicks(context, SAMPLE_INTERVAL_TICKS) &&
      elapsed > RESTORE_AT_TICK &&
      elapsed < TICK_BUDGET
    ) {
      lines.push(`Recovery — ${gridLine(context)}.`);
    }
    if (elapsed === TICK_BUDGET) {
      lines.push(
        `The outage closed after forty simulated seconds; the final picture: ` +
          `${gridLine(context)}.`
      );
    }
    return lines;
  },
};
