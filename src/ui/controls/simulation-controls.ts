import type { SimClock } from "../../sim/clock/index.js";

/**
 * The slice of a day/night system the controls drive: the current hour,
 * continuous advancement in real seconds, and a jump to an absolute hour.
 * Satisfied by DayNightSystem.
 */
export interface DayNightController {
  /** Current hour of day in [0, 24). */
  readonly hour: number;
  /** Advance the day by `dtSeconds` (the day/night system's own time base). */
  advance(dtSeconds: number): void;
  /** Jump to a specific hour of day. */
  setHour(hour: number): void;
}

/** Notified whenever a discrete control state changes (pause, speed, time). */
export type ControlsListener = () => void;

/** Simulation speed presets offered by the controls, as elapsed-time multipliers. */
export const SPEED_PRESETS: readonly number[] = [0.5, 1, 2, 4];

/**
 * Drives the simulation clock and the day/night cycle from real frame time.
 *
 * Speed scales how much elapsed time reaches the clock and the day/night
 * system together, so their relationship never drifts; pausing stops both.
 * Single-stepping fires exactly one clock tick plus one tick interval of
 * day/night time and works while paused. The controls own no simulation
 * state — they only gate and scale time for the systems they wrap.
 */
export class SimulationControls {
  private readonly clock: SimClock;
  private readonly dayNight: DayNightController;
  private readonly listeners = new Set<ControlsListener>();
  private paused = false;
  private speed = 1;
  /** Scaled elapsed time applied during the most recent advance(). */
  private lastScaledElapsed = 0;

  constructor(clock: SimClock, dayNight: DayNightController) {
    this.clock = clock;
    this.dayNight = dayNight;
  }

  /** Whether the simulation is paused. */
  get isPaused(): boolean {
    return this.paused;
  }

  /** Current speed multiplier applied to elapsed time. */
  get currentSpeed(): number {
    return this.speed;
  }

  /** Current hour of day in [0, 24). */
  get hour(): number {
    return this.dayNight.hour;
  }

  /** Scaled elapsed time applied during the most recent advance(). */
  get scaledElapsed(): number {
    return this.lastScaledElapsed;
  }

  /** Pause the simulation: no further ticks or day/night time until resumed. */
  pause(): void {
    if (this.paused) {
      return;
    }
    this.paused = true;
    this.clock.pause();
    this.notify();
  }

  /** Resume the simulation after a pause. */
  resume(): void {
    if (!this.paused) {
      return;
    }
    this.paused = false;
    this.clock.resume();
    this.notify();
  }

  /** Toggle between paused and running. */
  togglePause(): void {
    if (this.paused) {
      this.resume();
    } else {
      this.pause();
    }
  }

  /**
   * Set the speed multiplier. Values outside SPEED_PRESETS are accepted so
   * callers are not restricted to the UI presets, but must be finite and
   * positive.
   */
  setSpeed(multiplier: number): void {
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      throw new RangeError("speed multiplier must be a positive number");
    }
    if (multiplier === this.speed) {
      return;
    }
    this.speed = multiplier;
    this.notify();
  }

  /**
   * Fire exactly one simulation tick plus one tick interval of day/night
   * time. Intended for use while paused; the underlying clock steps whether
   * or not it is running.
   */
  step(): void {
    this.clock.step();
    // One tick covers 1/tickRate seconds of the day/night time base, which
    // is exactly what advance() feeds per tick while running at any speed.
    this.dayNight.advance(1 / this.clock.tickRate);
    this.notify();
  }

  /** Jump the day/night cycle to a specific hour of day. */
  setTimeOfDay(hour: number): void {
    this.dayNight.setHour(hour);
    this.notify();
  }

  /**
   * Feed real elapsed frame seconds into the simulation. Returns the number
   * of clock ticks fired. While paused nothing advances and zero ticks are
   * reported; while running, elapsed time is multiplied by the speed.
   */
  advance(elapsedSeconds: number): number {
    this.lastScaledElapsed = this.paused ? 0 : elapsedSeconds * this.speed;
    if (this.paused) {
      return 0;
    }
    // The wrapped clock pauses itself internally; keep its state aligned
    // with the controls so update() accepts time again after a resume.
    if (!this.clock.isRunning()) {
      this.clock.resume();
    }
    this.dayNight.advance(this.lastScaledElapsed);
    return this.clock.update(this.lastScaledElapsed);
  }

  /** Subscribe to control-state changes. Returns an unsubscribe function. */
  onChange(listener: ControlsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
