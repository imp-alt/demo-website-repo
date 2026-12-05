import {
  type ClockState,
  type SimClock,
  type TickCallback,
  type TickId,
  type TickRate,
  type Unsubscribe,
  makeTickId,
} from "./types.js";

/**
 * Fixed-tick simulation clock.
 *
 * Accumulates real elapsed time and fires discrete ticks at the
 * configured rate. Supports pause / resume / step for deterministic
 * stepping. The tick counter is monotonically increasing, which makes
 * every run reproducible given the same sequence of update() calls.
 *
 * Multi-frequency updates are supported by creating multiple clocks at
 * different rates (e.g. a 60 Hz render clock and a 1 Hz economy clock).
 */
export class FixedTickClock implements SimClock {
  private _currentTick: TickId;
  private _tickRate: TickRate;
  private _state: ClockState;
  private _accumulator: number;
  private _callbacks: Set<TickCallback>;

  constructor(tickRate: TickRate) {
    this._currentTick = makeTickId(0);
    this._tickRate = tickRate;
    this._state = "paused";
    this._accumulator = 0;
    this._callbacks = new Set();
  }

  get currentTick(): TickId {
    return this._currentTick;
  }

  get tickRate(): TickRate {
    return this._tickRate;
  }

  get state(): ClockState {
    return this._state;
  }

  tick(): void {
    this._currentTick = makeTickId(this._currentTick + 1);
    for (const cb of this._callbacks) {
      cb(this._currentTick);
    }
  }

  pause(): void {
    this._state = "paused";
    this._accumulator = 0;
  }

  resume(): void {
    this._state = "running";
  }

  step(): void {
    this.tick();
  }

  isRunning(): boolean {
    return this._state === "running";
  }

  update(elapsedSeconds: number): number {
    if (this._state !== "running") {
      return 0;
    }

    this._accumulator += elapsedSeconds;
    const tickDuration = 1 / this._tickRate;
    let ticksFired = 0;

    while (this._accumulator >= tickDuration) {
      this._accumulator -= tickDuration;
      this.tick();
      ticksFired++;
    }

    return ticksFired;
  }

  onTick(callback: TickCallback): Unsubscribe {
    this._callbacks.add(callback);
    return () => {
      this._callbacks.delete(callback);
    };
  }
}
