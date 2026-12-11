import { SCENARIO_SECONDS_PER_DAY, type ScenarioContext } from "./types.js";

/** Hours the scenario clock advances per tick on the live world's cadence. */
export function hoursPerTick(context: ScenarioContext): number {
  return (context.world.tickSeconds / SCENARIO_SECONDS_PER_DAY) * 24;
}

/**
 * True on the single tick whose unwrapped hour lands nearest `hour`.
 * Milestone keys are compared as elapsed-tick integers derived from the
 * run's own opening hour, so a mark fires exactly once per run without
 * any state the scenario has to remember.
 */
export function atUnwrappedHour(
  context: ScenarioContext,
  hour: number
): boolean {
  const hpt = hoursPerTick(context);
  const startHour = context.hoursElapsed - context.elapsedTicks * hpt;
  const target = Math.round((hour - startHour) / hpt);
  return target >= 0 && context.elapsedTicks === target;
}

/** True every `interval` ticks after the baseline moment (elapsed 0). */
export function everyNTicks(
  context: ScenarioContext,
  interval: number
): boolean {
  return context.elapsedTicks > 0 && context.elapsedTicks % interval === 0;
}
