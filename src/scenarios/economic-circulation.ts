import type { LiveWorld } from "../sim/live-world.js";
import { everyNTicks } from "./schedule.js";
import { readCitizenFlows } from "./readings.js";
import type { Scenario } from "./types.js";

/** The morning shift: circulation at its busiest stretch. */
const START_HOUR = 8;

// Thirty simulated seconds of the work day in motion.
const TICK_BUDGET = 300;

/** Ticks between movement readings. */
const SAMPLE_INTERVAL_TICKS = 60;

/** Workplace building id → kind, for grouping employment by what employs. */
function workplaceKinds(world: LiveWorld): Map<string, string> {
  const kinds = new Map<string, string>();
  for (const building of world.scaleWorld.buildings) {
    kinds.set(building.id, building.type);
  }
  return kinds;
}

/**
 * Economic Circulation: a slice of the work day observed across the systems
 * that keep the city supplied — workers holding workplace assignments and
 * walking to them, the delivery shuttle logging real distance on the road
 * network each tick, and the utility grid keeping every operating node
 * powered. Nothing here is modelled aside: journeys, vehicle positions, and
 * supply states are read from the same systems the overlays render.
 */
export const economicCirculation: Scenario = {
  id: "economic-circulation",
  title: "Economic Circulation",
  capability:
    "See the economy move: assigned workers stream to their workplaces while " +
    "delivery shuttles log real distance on the road network and the grid keeps " +
    "operating nodes supplied.",
  startHour: START_HOUR,
  tickBudget: TICK_BUDGET,

  observe(context) {
    const { world } = context;
    const lines: string[] = [];

    if (context.elapsedTicks === 0) {
      const kinds = workplaceKinds(world);
      const byKind = new Map<string, number>();
      let employed = 0;
      for (const citizen of world.populationSim.citizens) {
        const workplace = citizen.workBuildingId;
        if (workplace === null) {
          continue;
        }
        employed += 1;
        const kind = kinds.get(workplace) ?? "unknown";
        byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
      }
      const breakdown = [...byKind.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([kind, count]) => `${String(count)} ${kind}`)
        .join(", ");
      const buildings = world.utilityNetwork.allBuildings();
      const operational = buildings.filter((b) => b.operational).length;
      lines.push(
        `${String(employed)} of ${String(world.populationSim.citizens.length)} ` +
          `residents hold workplace assignments (${breakdown || "none yet"}); ` +
          `${String(operational)} of ${String(buildings.length)} buildings run ` +
          `on full utility supply.`
      );
    }
    if (everyNTicks(context, SAMPLE_INTERVAL_TICKS)) {
      const flows = readCitizenFlows(world);
      const shuttle = world.vehicleSystem.vehicleOf("vehicle-delivery");
      const legged =
        shuttle === null
          ? 0
          : Math.hypot(
              shuttle.position.x - shuttle.previousPosition.x,
              shuttle.position.z - shuttle.previousPosition.z
            );
      lines.push(
        `T+${(context.elapsedTicks * world.tickSeconds).toFixed(0)}s — ` +
          `${String(flows.commutingToWork)} commuters en route, ` +
          `${String(flows.runningErrands)} errand runs, ` +
          `${String(flows.headingHome)} heading home; the delivery shuttle ` +
          `legged ${legged.toFixed(2)} world units this tick (${shuttle?.state ?? "unregistered"}).`
      );
    }
    if (context.elapsedTicks === TICK_BUDGET) {
      lines.push(
        "A slice of the work day: people and goods circulate together — every " +
          "figure above was journaled by the running simulation."
      );
    }
    return lines;
  },
};
