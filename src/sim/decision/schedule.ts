import type { CitizenPersonality } from "../citizen-types.js";
import type { ActivityId } from "./types.js";

/**
 * The daily-rhythm schedule: a pure, deterministic map from hour of day to
 * what a citizen's day is supposed to look like at that moment. The live
 * population loop consults it whenever no urgent need bites, so the city
 * shows a believable daily rhythm — morning commutes, midday errands and
 * meals, evening leisure and homecoming, night sleep — instead of an
 * undifferentiated wander.
 *
 * Personality modulates the rhythm without changing its shape: industrious
 * citizens follow the work plan more reliably, adventurous citizens tilt
 * their errands toward novel (civic) venues, and sociable citizens tilt
 * their evenings toward socializing. Everything here is a pure function of
 * its inputs; per-citizen variety comes from the seeded draws the caller
 * feeds in.
 */

/** What the day plan calls for at one point of the daily cycle. */
export type DayPhase =
  /** Night: citizens are home asleep. */
  | "sleep"
  /** Early morning: the commute to work peaks. */
  | "commute"
  /** Late morning / afternoon: at the workplace. */
  | "work"
  /** Midday: errands and lunch out of the house. */
  | "midday"
  /** Evening: leisure and socializing before winding down. */
  | "leisure"
  /** Late evening: heading home to wind down. */
  | "homebound";

/** One hour band of the daily cycle. Bands tile [0, 24) without overlap. */
export interface DayPhaseBand {
  readonly startHour: number;
  /** Exclusive; 24 means midnight. */
  readonly endHour: number;
  readonly phase: DayPhase;
}

/**
 * The day's bands. Chosen so every phase the acceptance criteria name has
 * a defined peak: commuting dominates the early morning, meals and errands
 * the midday, homecoming and leisure the evening, and sleep the small
 * hours.
 */
export const DAY_PHASE_BANDS: readonly DayPhaseBand[] = [
  { startHour: 0, endHour: 6, phase: "sleep" },
  { startHour: 6, endHour: 9, phase: "commute" },
  { startHour: 9, endHour: 12, phase: "work" },
  { startHour: 12, endHour: 14, phase: "midday" },
  { startHour: 14, endHour: 17, phase: "work" },
  { startHour: 17, endHour: 20, phase: "leisure" },
  { startHour: 20, endHour: 22, phase: "homebound" },
  { startHour: 22, endHour: 24, phase: "sleep" },
];

/** Folds any hour into [0, 24), mirroring the district-hours convention. */
export function normalizeScheduleHour(hour: number): number {
  if (!Number.isFinite(hour)) {
    throw new Error(`Schedule requires a finite hour, got ${hour}`);
  }
  return ((hour % 24) + 24) % 24;
}

/** The daily phase active at `hour`; never null for a valid hour. */
export function dayPhaseAt(hour: number): DayPhase {
  const h = normalizeScheduleHour(hour);
  for (const band of DAY_PHASE_BANDS) {
    if (h >= band.startHour && h < band.endHour) {
      return band.phase;
    }
  }
  // Unreachable while the bands tile [0, 24); kept total for safety.
  return "sleep";
}

/**
 * What a phase plans: where citizens headed during it go, which activity
 * the trip performs on arrival, and whether arriving citizens stay put
 * through the phase (a worker stays at the workplace, a sleeper at home)
 * rather than starting another trip.
 */
export interface PhasePlan {
  /** The journey kind the phase plans when a citizen must move. */
  readonly trip: "work" | "home" | "errand";
  /**
   * The catalog activity performed on arrival; null when the phase picks
   * its errand activity per decision (see `chooseErrandActivity`).
   */
  readonly activity: ActivityId | null;
  /** True when arriving at the phase anchor counts as staying put. */
  readonly staysPut: boolean;
}

/** The plan for one phase. Pure: same phase always yields the same plan. */
export function planForPhase(phase: DayPhase): PhasePlan {
  switch (phase) {
    case "commute":
    case "work":
      return { trip: "work", activity: "work", staysPut: true };
    case "midday":
      // Errands out of the house; the activity is picked per decision.
      return { trip: "errand", activity: null, staysPut: false };
    case "leisure":
      return { trip: "errand", activity: null, staysPut: false };
    case "homebound":
      return { trip: "home", activity: "rest", staysPut: true };
    case "sleep":
      return { trip: "home", activity: "sleep", staysPut: true };
  }
}

/**
 * How reliably a citizen of this industriousness follows the work plan:
 * 0.5 at trait 0 rising to 1.0 at trait 1. The live loop draws one seeded
 * Bernoulli per citizen against this rate, so high-industriousness groups
 * commute measurably more reliably than low ones while individuals still
 * vary.
 */
export function workAdherenceProbability(
  personality: CitizenPersonality | null
): number {
  const trait = clamp01(personality?.industriousness ?? 0);
  return 0.5 + 0.5 * trait;
}

/**
 * The chance an adventurous citizen seeks novel (civic-hosted) venues when
 * out on errands; 0 for a citizen without personality. Drawn once per
 * citizen by the live loop, so the tendency is stable across the day.
 */
export function noveltySeekingProbability(
  personality: CitizenPersonality | null
): number {
  return clamp01(personality?.adventurousness ?? 0);
}

/**
 * Picks the errand activity for an out-and-about phase. Midday leans to
 * meals; the evening leans social and leisurely. Personality tilts the
 * weights — adventurousness favors leisure, sociability favors
 * socializing — and `draw` (in [0, 1), supplied by the caller's seeded
 * stream) resolves the weighted choice, keeping the result deterministic
 * and varied across citizens.
 */
export function chooseErrandActivity(
  phase: DayPhase,
  personality: CitizenPersonality | null,
  draw: number
): ActivityId {
  const sociability = clamp01(personality?.sociability ?? 0);
  const adventurousness = clamp01(personality?.adventurousness ?? 0);
  const pool: readonly (readonly [ActivityId, number])[] =
    phase === "midday"
      ? [
          ["eat", 0.55],
          ["leisure", 0.25 + 0.2 * adventurousness],
          ["socialize", 0.2 + 0.2 * sociability],
        ]
      : [
          ["socialize", 0.3 + 0.4 * sociability],
          ["leisure", 0.4 + 0.25 * adventurousness],
          ["rest", 0.25],
        ];
  const total = pool.reduce((sum, [, weight]) => sum + weight, 0);
  let remaining = clamp01(draw) * total;
  for (const [activity, weight] of pool) {
    remaining -= weight;
    if (remaining < 0) {
      return activity;
    }
  }
  return pool[pool.length - 1][0];
}

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}
