import {
  FixedTickClock,
  makeTickRate,
  type TickId,
} from "../../src/sim/clock/index.js";

/** Result of a headless harness run. */
export interface HarnessResult {
  readonly finalTick: TickId;
  readonly ticksElapsed: number;
}

/**
 * Runs a headless simulation: creates a FixedTickClock at the given rate,
 * resumes it, feeds elapsed time for exactly `n` ticks, and returns the
 * final tick and count of ticks fired.
 *
 * No renderer or DOM is required — this function is pure and deterministic.
 */
export function runHeadless(ticksPerSecond: number, n: number): HarnessResult {
  const rate = makeTickRate(ticksPerSecond);
  const clock = new FixedTickClock(rate);

  let tickCount = 0;
  clock.onTick(() => {
    tickCount++;
  });

  clock.resume();

  const tickDuration = 1 / ticksPerSecond;
  const totalElapsed = tickDuration * n;

  clock.update(totalElapsed);

  return {
    finalTick: clock.currentTick,
    ticksElapsed: tickCount,
  };
}
