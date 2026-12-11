import type { LiveWorld } from "../sim/live-world.js";
import { activityLabelAt, isOpenAt } from "../world/districts/activity.js";
import { atUnwrappedHour } from "./schedule.js";
import { readCitizenFlows } from "./readings.js";
import type { Scenario } from "./types.js";

/** Half past the evening commuter window's opening hour. */
const START_HOUR = 17.5;

// Six simulated hours: the evening peak drains and the night settles in.
const TICK_BUDGET = 300;

// Hour marks across the wind-down: window close, dusk, closing time, late night.
const WINDOW_CLOSES = 18;
const DUSK = 20;
const CLOSING_TIME = 22;
const LATE_NIGHT = 23;
const NIGHT_DONE = 23.5;

function congestionOf(world: LiveWorld): number {
  return world.trafficSystem.getCityTraffic().averageCongestion;
}

/**
 * Nightfall: pins the clock inside the evening commute window and lives
 * through the wind-down. The rush demand lifts away at the window's close,
 * district schedules shut commerce and lock park gates band by band, and
 * the population's journeys drift home — all read live, so the fading city
 * is the simulation's own.
 */
export const nightfall: Scenario = {
  id: "nightfall",
  title: "Nightfall",
  capability:
    "Watch the day end: commuter demand lifts away at the window's close, " +
    "commercial shutters come down and park gates lock band by band, and " +
    "congestion fades to night levels on the live traffic grid.",
  startHour: START_HOUR,
  tickBudget: TICK_BUDGET,

  observe(context) {
    const { world } = context;
    const lines: string[] = [];
    const flows = readCitizenFlows(world);

    if (context.elapsedTicks === 0) {
      lines.push(
        `Clock pinned inside the evening window — congestion ` +
          `${congestionOf(world).toFixed(3)} while commuter demand still rides ` +
          `the roads; ${String(flows.walking)} residents on the move.`
      );
    }
    if (atUnwrappedHour(context, WINDOW_CLOSES)) {
      lines.push(
        `The 16–18 commuter window has closed — its virtual demand lifted off ` +
          `every segment; average congestion falls to ` +
          `${congestionOf(world).toFixed(3)}.`
      );
    }
    if (atUnwrappedHour(context, DUSK)) {
      lines.push(
        `Dusk: parks ${isOpenAt("park", context.hour) ? "still take strollers" : "have locked their gates"}, ` +
          `public counters ${isOpenAt("public", context.hour) ? "open" : "dark"}; ` +
          `${String(flows.headingHome)} of ${String(flows.walking)} walkers are ` +
          `heading home.`
      );
    }
    if (atUnwrappedHour(context, CLOSING_TIME)) {
      lines.push(
        `Closing time: commercial districts go "${activityLabelAt(
          "commercial",
          context.hour
        )}" — visiting venues ${isOpenAt("commercial", context.hour) ? "operate" : "shut for the night"}; ` +
          `congestion ${congestionOf(world).toFixed(3)} on thinning streets.`
      );
    }
    if (atUnwrappedHour(context, LATE_NIGHT)) {
      lines.push(
        `Late night: residential streets enter their "${activityLabelAt(
          "residential",
          context.hour
        )}" band while industrial "${activityLabelAt(
          "industrial",
          context.hour
        )}" keeps one shift lit.`
      );
    }
    if (atUnwrappedHour(context, NIGHT_DONE)) {
      lines.push(
        `Nightfall complete — average congestion ` +
          `${congestionOf(world).toFixed(3)} with ${String(
            flows.walking
          )} residents still out of doors.`
      );
    }
    return lines;
  },
};
