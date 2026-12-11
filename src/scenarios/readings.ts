import type { LiveWorld } from "../sim/live-world.js";
import type { JourneyKind } from "../sim/population.js";

/** The population's live movement picture at one moment. */
export interface CitizenFlowReading {
  /** Residents tracked by the simulation. */
  readonly population: number;
  /** Citizens with a route underway right now. */
  readonly walking: number;
  /** Citizens between journeys. */
  readonly idle: number;
  /** Walking citizens whose journey targets home. */
  readonly headingHome: number;
  /** Walking citizens whose journey targets a workplace. */
  readonly commutingToWork: number;
  /** Walking citizens out on errands. */
  readonly runningErrands: number;
}

/** Reads every citizen's current intent into one flow snapshot. */
export function readCitizenFlows(world: LiveWorld): CitizenFlowReading {
  let walking = 0;
  let headingHome = 0;
  let commutingToWork = 0;
  let runningErrands = 0;
  for (const citizen of world.populationSim.citizens) {
    const intent = world.populationSim.intentOf(citizen.id);
    if (intent === null || intent.state !== "walking") {
      continue;
    }
    walking += 1;
    switch (intent.kind) {
      case "home":
        headingHome += 1;
        break;
      case "work":
        commutingToWork += 1;
        break;
      case "errand":
        runningErrands += 1;
        break;
    }
  }
  const population = world.populationSim.citizens.length;
  return {
    population,
    walking,
    idle: population - walking,
    headingHome,
    commutingToWork,
    runningErrands,
  };
}

/**
 * Journeys committed since `sinceTick`, counted by kind — read straight
 * out of the per-citizen decision journals, never a counter the scenario
 * keeps.
 */
export function journeysSince(
  world: LiveWorld,
  sinceTick: number
): Record<JourneyKind, number> & { total: number } {
  const counts = { home: 0, work: 0, errand: 0, total: 0 };
  for (const citizen of world.populationSim.citizens) {
    for (const journey of world.populationSim.journeysOf(citizen.id)) {
      if (journey.tick > sinceTick) {
        counts[journey.kind] += 1;
        counts.total += 1;
      }
    }
  }
  return counts;
}
