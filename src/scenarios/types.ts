import type { TickId } from "../sim/clock/index.js";
import {
  LIVE_TICK_SECONDS,
  SIM_DAY_SECONDS,
  type LiveWorld,
} from "../sim/live-world.js";

/** Where a scenario run stands on the shared world. */
export type ScenarioRunStatus = "idle" | "running" | "completed";

/**
 * Simulated seconds one scenario day spans: the live world's simulated day,
 * so the scenario clock, the visible sky, and the lab tracker agree.
 */
export const SCENARIO_SECONDS_PER_DAY = SIM_DAY_SECONDS;

/** Ticks in one scenario day at the live world's tick size. */
export const SCENARIO_DAY_TICKS = SIM_DAY_SECONDS / LIVE_TICK_SECONDS;

/** Timeline rows kept by a runner; the oldest are dropped past the bound. */
export const MAX_TIMELINE_ROWS = 400;

/**
 * One narrated line a scenario recorded from genuine simulation state:
 * never scripted prose about fake readings, only what the assembled world
 * showed at this tick and hour.
 */
export interface ScenarioObservation {
  /** Absolute clock tick the observation belongs to. */
  readonly tick: TickId;
  /** Hour of day [0, 24) at the observation moment. */
  readonly hour: number;
  /** The line a human reads in the timeline. */
  readonly text: string;
}

/** What a scenario may read and manipulate while its run is in flight. */
export interface ScenarioContext {
  /** The shared assembled world; scenarios pull real levers on it. */
  readonly world: LiveWorld;
  /** Absolute clock tick of this moment. */
  readonly tick: TickId;
  /** Ticks elapsed since this scenario's run started (0 before the first). */
  readonly elapsedTicks: number;
  /** Hour of day [0, 24) at this moment. */
  readonly hour: number;
  /** Unwrapped hours since the run opened: startHour plus elapsed time. */
  readonly hoursElapsed: number;
  /** Simulated seconds since the simulation began, from the clock base. */
  readonly nowSeconds: number;
}

/**
 * One demonstration scenario: a title and capability a human discovers, an
 * opening hour, a tick budget, and the two hooks that make it genuine —
 * `setup` manipulates the shared world once before ticking starts, and
 * `observe` reads the world after every tick, returning the lines the
 * timeline shows. Everything a scenario reports must come out of these
 * reads; prerecorded or fabricated outcomes are out by definition.
 */
export interface Scenario {
  /** Stable slug identifying the scenario across runs. */
  readonly id: string;
  /** The name shown on its card. */
  readonly title: string;
  /** The capability this scenario makes visible, in one sentence. */
  readonly capability: string;
  /** Hour of day [0, 24) the run opens at. */
  readonly startHour: number;
  /** How many ticks the scripted run lasts before it completes. */
  readonly tickBudget: number;
  /** Applies the scenario's manipulation once, before the first tick. */
  setup?(context: ScenarioContext): void;
  /** Reads the world at one moment; returns the timeline lines to append. */
  observe(context: ScenarioContext): readonly string[];
}
