/**
 * Adaptive detail level derived from observed frame pacing.
 *
 * - `full` — every visible entity is drawn and updated at full cadence.
 * - `reduced` — distant entities are dropped earlier to protect the frame.
 * - `minimal` — only nearby entities are drawn; decision cadences stretch.
 */
export type AdaptiveLevel = "full" | "reduced" | "minimal";

export interface FrameBudgetOptions {
  /** Exponentially-weighted half-life of the frame-time average, ms. */
  readonly smoothingHalfLifeMs?: number;
}

/**
 * Frame times at or above which a level is considered unsustainable. Each
 * transition has its own threshold so the estimate hovering near one number
 * cannot flap the level back and forth frame to frame: dropping out of a
 * level happens below its "down" threshold, climbing back only above its
 * "up" threshold.
 */
const LEVEL_THRESHOLDS: Readonly<
  Record<AdaptiveLevel, { readonly downFps: number; readonly upFps: number }>
> = {
  full: { downFps: 45, upFps: Infinity },
  reduced: { downFps: 28, upFps: 52 },
  minimal: { downFps: -Infinity, upFps: 36 },
};

/**
 * Rolling frame-time tracker exposing an adaptive detail level.
 *
 * Pure and clock-driven: the caller feeds measured frame durations, never
 * reads a wall clock itself, so behaviour is deterministic under test. The
 * average is an exponential moving average whose weight decays with the
 * supplied frame duration, so slow frames age the estimate at the same rate
 * as fast ones. Levels move with hysteresis (see LEVEL_THRESHOLDS) and the
 * first reading starts from `full`.
 */
export class FrameBudget {
  private readonly halfLifeMs: number;
  private averageFrameMs = 0;
  private currentLevel: AdaptiveLevel = "full";
  private samples = 0;

  constructor(options: FrameBudgetOptions = {}) {
    this.halfLifeMs = options.smoothingHalfLifeMs ?? 1000;
    if (!Number.isFinite(this.halfLifeMs) || this.halfLifeMs <= 0) {
      throw new RangeError(
        `smoothingHalfLifeMs must be positive and finite, got ${String(this.halfLifeMs)}`
      );
    }
  }

  /** Records one finished frame's duration in milliseconds. */
  recordFrame(frameMs: number): void {
    if (!Number.isFinite(frameMs) || frameMs <= 0) {
      return;
    }
    // Weight so the estimate halves once per half-life regardless of how
    // long an individual frame was.
    const alpha = 1 - Math.pow(0.5, frameMs / this.halfLifeMs);
    this.averageFrameMs += alpha * (frameMs - this.averageFrameMs);
    this.samples += 1;
    this.currentLevel = this.nextLevel(this.currentLevel, this.fps);
  }

  /** Smoothed frames per second; Infinity until the first valid frame. */
  get fps(): number {
    if (this.samples === 0 || this.averageFrameMs <= 0) {
      return Infinity;
    }
    return 1000 / this.averageFrameMs;
  }

  /** Smoothed average frame duration in milliseconds. */
  get smoothedFrameMs(): number {
    return this.averageFrameMs;
  }

  /** True once at least one frame has been recorded. */
  get hasSamples(): boolean {
    return this.samples > 0;
  }

  /** The adaptive level the current frame pacing supports. */
  get level(): AdaptiveLevel {
    return this.currentLevel;
  }

  private nextLevel(level: AdaptiveLevel, fps: number): AdaptiveLevel {
    const thresholds = LEVEL_THRESHOLDS[level];
    if (fps < thresholds.downFps && level !== "minimal") {
      return level === "full" ? "reduced" : "minimal";
    }
    if (fps >= thresholds.upFps && level !== "full") {
      return level === "minimal" ? "reduced" : "full";
    }
    return level;
  }
}
