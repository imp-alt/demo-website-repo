import type { LiveWorld } from "../sim/live-world.js";
import { activityLabelAt, isOpenAt } from "../world/districts/activity.js";
import { atUnwrappedHour } from "./schedule.js";
import { readCitizenFlows } from "./readings.js";
import { SCENARIO_DAY_TICKS, type Scenario } from "./types.js";

/** Dawn: the run opens before the commute so the whole day stays in view. */
const START_HOUR = 5;

// Unwrapped hour marks across one full day from dawn (the run ends back at
// 29, i.e. 05:00 the next morning).
const MORNING_COMMUTE = 7;
const MIDDAY = 12;
const EVENING_BEGINS = 17;
const NIGHTFALL = 20;
const MIDNIGHT = 24;
const DAY_DONE = START_HOUR + 24;

function congestionLine(world: LiveWorld): string {
  const traffic = world.trafficSystem.getCityTraffic();
  return (
    `citywide average congestion ${traffic.averageCongestion.toFixed(3)} ` +
    `(busiest segment ${traffic.maxCongestion.toFixed(3)}, ` +
    `${String(traffic.occupiedSegmentCount)} of ${String(traffic.segmentCount)} ` +
    `segments carrying vehicles)`
  );
}

/**
 * A Day in the Life: one full simulated day from dawn, narrated at its
 * turning points. Every figure comes from the live systems at that moment —
 * the traffic grid's congestion reads, the population's journey intents,
 * and the district schedules the city's buildings follow — so the phases
 * shown are what the simulation actually did, never a scripted tour.
 */
export const aDayInTheLife: Scenario = {
  id: "a-day-in-the-life",
  title: "A Day in the Life",
  capability:
    "Watch one full simulated day unfold: the commute peaks, the midday trade, " +
    "the evening wind-down and the night shift, each read from live traffic, " +
    "citizen journeys, and district schedules.",
  startHour: START_HOUR,
  tickBudget: SCENARIO_DAY_TICKS,

  observe(context) {
    const { world } = context;
    const flows = readCitizenFlows(world);
    const lines: string[] = [];

    if (context.elapsedTicks === 0) {
      lines.push(
        `Dawn over the city: ${String(flows.walking)} of ` +
          `${String(flows.population)} residents already on the move. ` +
          `${congestionLine(world)}.`
      );
    }
    if (atUnwrappedHour(context, MORNING_COMMUTE)) {
      lines.push(
        `Morning commute: the 7–9 rush window lifts road demand — ` +
          `${congestionLine(world)}. ${String(flows.commutingToWork)} residents ` +
          `are walking to work.`
      );
    }
    if (atUnwrappedHour(context, MIDDAY)) {
      const band = activityLabelAt("commercial", context.hour);
      lines.push(
        `Midday: commercial districts are in their "${band}" band; ` +
          `${String(flows.runningErrands)} errand runs underway citywide while ` +
          `${String(flows.idle)} residents linger between journeys.`
      );
    }
    if (atUnwrappedHour(context, EVENING_BEGINS)) {
      lines.push(
        `Evening: residential neighbourhoods enter their "${activityLabelAt(
          "residential",
          context.hour
        )}" band as the commuter windows empty — ${congestionLine(world)}.`
      );
    }
    if (atUnwrappedHour(context, NIGHTFALL)) {
      const parksOpen = isOpenAt("park", context.hour);
      lines.push(
        `Nightfall: park gates ${parksOpen ? "stay open" : "are locked"}, ` +
          `public counters ${isOpenAt("public", context.hour) ? "serve" : "go dark"}; ` +
          `the streets thin to ${String(flows.walking)} walkers, ` +
          `${String(flows.headingHome)} of them heading home.`
      );
    }
    if (atUnwrappedHour(context, MIDNIGHT)) {
      lines.push(
        `Midnight: commerce sleeps ("${activityLabelAt("commercial", context.hour)}") ` +
          `while the industrial "${activityLabelAt("industrial", context.hour)}" ` +
          `carries on — ${String(flows.walking)} residents still moving.`
      );
    }
    if (atUnwrappedHour(context, DAY_DONE)) {
      lines.push(
        `The day closes where it opened: a full simulation day observed end to ` +
          `end — ${congestionLine(world)}.`
      );
    }
    return lines;
  },
};
