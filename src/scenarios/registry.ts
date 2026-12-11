import { aDayInTheLife } from "./day-in-the-life.js";
import { rushHour } from "./rush-hour.js";
import { lunchBreak } from "./lunch-break.js";
import { supplyShortage } from "./supply-shortage.js";
import { garbageCrisis } from "./garbage-crisis.js";
import { economicCirculation } from "./economic-circulation.js";
import { nightfall } from "./nightfall.js";
import { populationStress } from "./population-stress.js";
import type { Scenario } from "./types.js";

/**
 * The eight §23 demonstration scenarios in presentation order: the day at a
 * glance first, then its peaks, then the municipal crises, the economy, the
 * night, and finally the load ceiling. Ids and titles are unique by
 * construction — each module owns exactly one scenario.
 */
export const SCENARIOS: readonly Scenario[] = [
  aDayInTheLife,
  rushHour,
  lunchBreak,
  supplyShortage,
  garbageCrisis,
  economicCirculation,
  nightfall,
  populationStress,
];

/** The scenario with this slug, or undefined when no card owns it. */
export function findScenario(id: string): Scenario | undefined {
  return SCENARIOS.find((scenario) => scenario.id === id);
}
