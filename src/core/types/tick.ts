/**
 * A single simulation tick.
 *
 * The simulation advances in discrete ticks. Each tick carries:
 * - `number`: the monotonically increasing tick index (starting at 0).
 * - `timestamp`: the wall-clock time (ms since epoch) when the tick was processed.
 * - `deltaSeconds`: the simulated time elapsed during this tick, in seconds.
 */
export interface Tick {
  readonly number: number;
  readonly timestamp: number;
  readonly deltaSeconds: number;
}
