import type { NeedConfig, NeedKey, NeedsAccumulator } from "./types.js";

const NEED_KEYS: readonly NeedKey[] = [
  "hunger",
  "thirst",
  "energy",
  "hygiene",
  "comfort",
  "social",
  "leisure",
];

/**
 * Creates an accumulator that advances every need by `rate * deltaSeconds`
 * and clamps the result into the need's configured bounds.
 *
 * Clamping to bounds is what keeps needs legal for later decision logic:
 * M2.2 readers expect values in [0, 1], so a need that has reached full
 * urgency stops rising, and a negative rate never drives it below its
 * lower bound.
 *
 * Pure: the input record is not mutated.
 */
export function createNeedsAccumulator(config: NeedConfig): NeedsAccumulator {
  return (needs, deltaSeconds) => {
    const next = {} as Record<NeedKey, number>;
    for (const key of NEED_KEYS) {
      const { rate, lower, upper } = config[key];
      const value = needs[key] + rate * deltaSeconds;
      next[key] = Math.min(Math.max(value, lower), upper);
    }
    return next;
  };
}

/** Single-step helper: advance needs by deltaSeconds with the given config. */
export function accumulateNeeds(
  needs: Readonly<Record<NeedKey, number>>,
  deltaSeconds: number,
  config: NeedConfig
): Record<NeedKey, number> {
  return createNeedsAccumulator(config)(needs, deltaSeconds);
}
