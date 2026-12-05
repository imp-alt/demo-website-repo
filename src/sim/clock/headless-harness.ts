import { FixedTickClock } from "./fixed-tick-clock.js";
import { makeTickRate, type TickId } from "./types.js";

/** Result of a headless harness run. */
export interface HarnessResult {
  /** The final tick count after advancing. */
  readonly finalTick: TickId;
  /** Total number of ticks that elapsed during the run. */
  readonly ticksElapsed: number;
}

/**
 * Headless harness that proves deterministic tick advancement.
 *
 * Creates a FixedTickClock at the given rate, subscribes a tick counter,
 * feeds exactly enough elapsed time to advance `n` ticks, and returns
 * the final tick and the count of ticks fired. No renderer or DOM is
 * required — this function is pure and deterministic.
 *
 * @param ticksPerSecond - The tick rate for the clock.
 * @param n - Number of ticks to advance.
 * @returns HarnessResult with the final tick and elapsed count.
 */
export function runHeadlessHarness(
  ticksPerSecond: number,
  n: number
): HarnessResult {
  const rate = makeTickRate(ticksPerSecond);
  const clock = new FixedTickClock(rate);

  let tickCount = 0;
  clock.onTick(() => {
    tickCount++;
  });

  clock.resume();

  // Feed exactly the time needed for n ticks.
  const tickDuration = 1 / ticksPerSecond;
  const totalElapsed = tickDuration * n;

  // Feed in one large chunk to exercise the accumulator.
  clock.update(totalElapsed);

  return {
    finalTick: clock.currentTick,
    ticksElapsed: tickCount,
  };
}
