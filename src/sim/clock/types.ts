/** Branded numeric type for tick identifiers. */
export type TickId = number & { readonly __brand: "TickId" };

/** Ticks per second — defines the simulation speed. */
export type TickRate = number & { readonly __brand: "TickRate" };

/** Whether the clock is actively advancing or frozen. */
export type ClockState = "running" | "paused";

/**
 * Simulation clock interface.
 *
 * The clock owns a monotonic tick counter and a fixed-tick cadence.
 * It is independent of the render frame rate: the renderer may run at
 * 60 fps while the simulation advances at a configured tick rate.
 */
export interface SimClock {
  /** Current tick identifier. */
  readonly currentTick: TickId;

  /** Configured tick rate (ticks per second). */
  readonly tickRate: TickRate;

  /** Current clock state. */
  readonly state: ClockState;

  /**
   * Advance the clock by one tick.
   * Called internally by the fixed-tick loop or externally by step().
   */
  tick(): void;

  /** Pause the clock — no further ticks until resume(). */
  pause(): void;

  /** Resume the clock after a pause. */
  resume(): void;

  /** Advance exactly one tick regardless of pause state. */
  step(): void;

  /** Whether the clock is currently running. */
  isRunning(): boolean;

  /**
   * Feed real elapsed time (in seconds) into the clock.
   * The clock accumulates time and fires ticks at the configured rate.
   * Returns the number of ticks fired during this update.
   */
  update(elapsedSeconds: number): number;

  /** Register a callback invoked on every tick. */
  onTick(callback: TickCallback): Unsubscribe;
}

/** Callback invoked on each tick. */
export type TickCallback = (tick: TickId) => void;

/** Removes a previously registered callback. */
export type Unsubscribe = () => void;

/** Create a branded TickId from a plain number. */
export function makeTickId(n: number): TickId {
  return n as TickId;
}

/** Create a branded TickRate from a plain number. */
export function makeTickRate(ticksPerSecond: number): TickRate {
  return ticksPerSecond as TickRate;
}
