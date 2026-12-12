import type { NeedKey } from "./types.js";

/**
 * Unmet-need consequences: how long a need has sat at critical urgency,
 * and what the simulation does when it stays there for a full day. A need
 * that reaches maximum urgency and stays there is not just loud — after a
 * simulated day of neglect the citizen pays a visible price (an energy
 * penalty written into their needs) and is pushed toward forced relief of
 * that need, so ignoring needs forever has an observable consequence.
 */

/** Need urgency at or above which a need counts as critical. */
export const NEED_CRITICAL_URGENCY = 0.9;

/**
 * Simulated seconds a need must sit at critical urgency before the
 * consequence fires: one simulated day under the live-world time model
 * (`SIM_DAY_SECONDS` in `src/sim/live-world.ts`).
 */
export const UNMET_NEED_CONSEQUENCE_SECONDS = 240;

/**
 * Energy-need penalty applied once each time the consequence fires: the
 * exhaustion of going unmet all day. Written straight into the citizen's
 * energy need, so it is observable through the same store every reader
 * uses.
 */
export const UNMET_NEED_ENERGY_PENALTY = 0.25;

/** Per-need held-critical durations, in simulated seconds. */
export type CriticalDurations = Record<NeedKey, number>;

const NEED_KEYS: readonly NeedKey[] = [
  "hunger",
  "thirst",
  "energy",
  "hygiene",
  "comfort",
  "social",
  "leisure",
];

/** All durations zero: nothing is currently held critical. */
export function zeroCriticalDurations(): CriticalDurations {
  return {
    hunger: 0,
    thirst: 0,
    energy: 0,
    hygiene: 0,
    comfort: 0,
    social: 0,
    leisure: 0,
  };
}

/** One advance of the critical-duration tracker. */
export interface CriticalAdvanceResult {
  /** Updated per-need held-critical seconds. */
  readonly durations: CriticalDurations;
  /**
   * Needs whose held-critical duration crossed the full-day bound during
   * this step; the caller applies the consequence once per fired need.
   */
  readonly fired: readonly NeedKey[];
}

/**
 * Advances every need's held-critical duration by `deltaSeconds`:
 * a need at or above {@link NEED_CRITICAL_URGENCY} accumulates, any need
 * below it resets to zero, and a need reaching
 * {@link UNMET_NEED_CONSEQUENCE_SECONDS} reports as fired and restarts
 * from zero (a still-critical need can therefore fire again only after
 * another full neglected day). Pure: the input record is never mutated.
 */
export function advanceCriticalDurations(
  current: Readonly<CriticalDurations>,
  needs: Readonly<Record<NeedKey, number>>,
  deltaSeconds: number
): CriticalAdvanceResult {
  const durations = zeroCriticalDurations();
  const fired: NeedKey[] = [];
  for (const key of NEED_KEYS) {
    if (needs[key] >= NEED_CRITICAL_URGENCY) {
      const held = current[key] + deltaSeconds;
      if (held >= UNMET_NEED_CONSEQUENCE_SECONDS) {
        fired.push(key);
        // Restart from zero so a refire needs another full day critical.
        continue;
      }
      durations[key] = held;
    }
    // Below critical urgency the streak is broken: zero stays zero.
  }
  return { durations, fired };
}
