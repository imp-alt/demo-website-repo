import type { LiveWorld } from "../sim/live-world.js";
import { atUnwrappedHour } from "./schedule.js";
import type { Scenario } from "./types.js";

/** Half an hour before the 7–9 morning window opens. */
const START_HOUR = 6.5;

// The run ends at 10:00, past both the window's close and its decay:
// 3.5 in-world hours at the scenario clock's hours-per-tick.
const TICK_BUDGET = 70;

// Half-hourly readings across the window: inside it, at its edges, and
// after it, so the rise and the fall are both on the timeline.
const SAMPLE_HOURS: readonly number[] = [7, 7.5, 8, 8.5, 9, 9.5, 10];

function trafficLine(world: LiveWorld): string {
  const traffic = world.trafficSystem.getCityTraffic();
  const phase = traffic.isRushHour
    ? "rush window active"
    : "off-peak — no commuter demand added";
  return (
    `${phase}: average congestion ${traffic.averageCongestion.toFixed(3)}, ` +
    `busiest segment ${traffic.maxCongestion.toFixed(3)}, ` +
    `${String(traffic.occupiedSegmentCount)} segments carrying real vehicles`
  );
}

/**
 * Rush Hour: pins the clock half an hour before the morning commute window
 * and watches the traffic grid absorb it. The rush windows around the work
 * day add virtual commuter demand to every observed segment, so congestion
 * rises with the window and falls again once it closes — measured live
 * through the traffic system's own citywide reads, never simulated aside.
 */
export const rushHour: Scenario = {
  id: "rush-hour",
  title: "Rush Hour",
  capability:
    "See commuter demand arrive: congestion climbs while the 7–9 rush window " +
    "is active and drains away once it closes, read straight from the traffic " +
    "grid's citywide snapshot.",
  startHour: START_HOUR,
  tickBudget: TICK_BUDGET,

  observe(context) {
    const lines: string[] = [];
    if (context.elapsedTicks === 0) {
      lines.push(
        `Clock pinned a half hour before the morning window — baseline, ` +
          `${trafficLine(context.world)}.`
      );
    }
    for (const mark of SAMPLE_HOURS) {
      if (!atUnwrappedHour(context, mark)) {
        continue;
      }
      if (mark === 10) {
        lines.push(
          `The peak has passed — the window closed at 09:00 and demand drained: ` +
            `${trafficLine(context.world)}.`
        );
      } else {
        lines.push(`${trafficLine(context.world)}.`);
      }
    }
    return lines;
  },
};
