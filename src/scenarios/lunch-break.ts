import { entryAtHour, isOpenAt } from "../world/districts/activity.js";
import { journeysSince, readCitizenFlows } from "./readings.js";
import { atUnwrappedHour, everyNTicks } from "./schedule.js";
import type { Scenario } from "./types.js";

/** One hour before the midday rush band opens. */
const START_HOUR = 11;

// The run spans 11:00 → 14:00, closing as afternoon trade settles in.
const TICK_BUDGET = 150;

// Half-hourly samples: one arrival-journal window per sample.
const SAMPLE_INTERVAL_TICKS = 25;

/**
 * Lunch Break: pins the clock an hour before noon and watches the city's
 * midday commerce. The commercial schedule's midday-rush band is the
 * busiest of the day while public counters take their own lunch break;
 * errand journeys are counted live from the population's decision journals,
 * so what the timeline shows is what residents actually committed to
 * between 11:00 and 14:00.
 */
export const lunchBreak: Scenario = {
  id: "lunch-break",
  title: "Lunch Break",
  capability:
    "Follow the midday hour: commercial districts hit their busiest band while " +
    "civic counters close for lunch, and errand journeys stream out of the " +
    "shops — counted from real journey journals and district schedules.",
  startHour: START_HOUR,
  tickBudget: TICK_BUDGET,

  observe(context) {
    const { world } = context;
    const lines: string[] = [];
    const flows = readCitizenFlows(world);

    if (context.elapsedTicks === 0) {
      const morningBand = entryAtHour("commercial", context.hour);
      lines.push(
        `Clock pinned to the "${morningBand?.activity ?? "open"}" band, an hour ` +
          `before the midday rush — ${String(flows.runningErrands)} errand runs ` +
          `already underway.`
      );
    }
    if (atUnwrappedHour(context, 12)) {
      const civicOnBreak = !isOpenAt("public", context.hour);
      lines.push(
        `Midday rush: commercial street activity peaks at its daily maximum` +
          `${civicOnBreak ? " while public counters close for their lunch break" : ""}. ` +
          `${String(flows.walking)} citizens are out walking the city.`
      );
    }
    if (everyNTicks(context, SAMPLE_INTERVAL_TICKS)) {
      const sinceTick = context.tick - SAMPLE_INTERVAL_TICKS;
      const journeys = journeysSince(world, sinceTick);
      const band = entryAtHour("commercial", context.hour);
      lines.push(
        `Last half hour: ${String(journeys.total)} new journeys committed ` +
          `(${String(journeys.errand)} of them errands); ` +
          `${String(flows.runningErrands)} errand runs underway inside the ` +
          `"${band?.activity ?? "open"}" band.`
      );
    }
    if (atUnwrappedHour(context, 14)) {
      lines.push(
        `Afternoon trade: the lunch window folds into normal commerce — ` +
          `${String(flows.runningErrands)} errand runs and ` +
          `${String(flows.commutingToWork)} commutes still on the move.`
      );
    }
    return lines;
  },
};
