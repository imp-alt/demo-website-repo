/**
 * The seven citizen needs tracked by the simulation.
 *
 * Each need is a 0–1 value where 0 means fully satisfied and 1 means
 * maximum urgency. Needs are initialized to 0 (see createCitizen) and
 * accumulate over simulated time; later decision logic (M2.2) reads
 * them to choose activities.
 */
export type NeedKey =
  "hunger" | "thirst" | "energy" | "hygiene" | "comfort" | "social" | "leisure";

/**
 * Per-need dynamics: how fast the need rises per simulated second, and
 * the inclusive bounds the value is clamped into.
 */
export interface NeedDynamics {
  /** Rise rate per simulated second, in need units per second. */
  readonly rate: number;
  /** Lower bound (inclusive); needs never fall below this. */
  readonly lower: number;
  /** Upper bound (inclusive); needs never rise above this. */
  readonly upper: number;
}

/** Per-need configuration keyed by need name. */
export type NeedConfig = Record<NeedKey, NeedDynamics>;

/**
 * Advances a set of needs by a simulated time delta and returns the
 * new, clamped values. Pure: it never mutates its input.
 */
export type NeedsAccumulator = (
  needs: Readonly<Record<NeedKey, number>>,
  deltaSeconds: number
) => Record<NeedKey, number>;
