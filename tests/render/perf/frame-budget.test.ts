import { describe, expect, it } from "vitest";
import {
  FrameBudget,
  type AdaptiveLevel,
} from "../../../src/render/perf/frame-budget.js";

/** Feeds `count` frames of `frameMs` each and returns the final budget. */
function feedFrames(
  frameMs: number,
  count: number,
  options?: {
    smoothingHalfLifeMs?: number;
  }
): FrameBudget {
  const budget = new FrameBudget(options);
  for (let i = 0; i < count; i++) {
    budget.recordFrame(frameMs);
  }
  return budget;
}

describe("FrameBudget", () => {
  it("starts at full detail with no samples yet", () => {
    const budget = new FrameBudget();
    expect(budget.level).toBe("full");
    expect(budget.hasSamples).toBe(false);
    expect(budget.fps).toBe(Infinity);
  });

  it("holds full detail at a comfortable frame rate", () => {
    const budget = feedFrames(1000 / 60, 200, { smoothingHalfLifeMs: 50 });
    expect(budget.level).toBe("full");
    expect(budget.fps).toBeGreaterThan(55);
    expect(budget.fps).toBeLessThan(65);
  });

  it("drops detail step by step as frames stretch past the thresholds", () => {
    // 33 ms/frame ≈ 30 FPS: below the 45 FPS floor of "full", above the
    // 28 FPS floor of "reduced".
    const budget = feedFrames(33, 200, { smoothingHalfLifeMs: 50 });
    expect(budget.level).toBe("reduced");
  });

  it("falls to minimal when frames stay far below 30 FPS", () => {
    // 50 ms/frame = 20 FPS, below every level's floor.
    const budget = feedFrames(50, 300, { smoothingHalfLifeMs: 50 });
    expect(budget.level).toBe("minimal");
  });

  it("recovers to full only above the higher restoring threshold", () => {
    const stalled = feedFrames(50, 300, { smoothingHalfLifeMs: 50 });
    expect(stalled.level).toBe("minimal");

    // 50 FPS lifts out of minimal (>= 36) but stays short of the 52 FPS
    // needed to restore full detail.
    const hovering = new FrameBudget({ smoothingHalfLifeMs: 50 });
    for (let i = 0; i < 100; i++) hovering.recordFrame(50);
    for (let i = 0; i < 400; i++) hovering.recordFrame(1000 / 50);
    expect(hovering.level).toBe("reduced");

    const recovered = new FrameBudget({ smoothingHalfLifeMs: 50 });
    for (let i = 0; i < 100; i++) recovered.recordFrame(50);
    for (let i = 0; i < 400; i++) recovered.recordFrame(1000 / 60);
    expect(recovered.level).toBe("full");
  });

  it("does not flap while the estimate hovers inside the hysteresis band", () => {
    // Alternate fast and slow frames whose average sits near 45 FPS: the
    // level may settle, but must never oscillate frame to frame.
    const budget = new FrameBudget({ smoothingHalfLifeMs: 200 });
    const levels: AdaptiveLevel[] = [];
    for (let i = 0; i < 300; i++) {
      budget.recordFrame(i % 2 === 0 ? 1000 / 60 : 1000 / 25);
      levels.push(budget.level);
    }
    const tail = levels.slice(-50);
    expect(new Set(tail).size).toBe(1);
  });

  it("ignores invalid frame measurements", () => {
    const budget = new FrameBudget({ smoothingHalfLifeMs: 50 });
    budget.recordFrame(Number.NaN);
    budget.recordFrame(0);
    budget.recordFrame(-16);
    budget.recordFrame(Infinity);
    expect(budget.hasSamples).toBe(false);
    budget.recordFrame(20);
    expect(budget.hasSamples).toBe(true);
    // The smoothed estimate converges on 20 ms/frame (50 FPS) only after
    // several samples; one reading still carries the warm-up from zero.
    for (let i = 0; i < 200; i++) budget.recordFrame(20);
    expect(budget.fps).toBeCloseTo(50, 0);
  });

  it("rejects a non-positive smoothing half-life", () => {
    expect(() => new FrameBudget({ smoothingHalfLifeMs: 0 })).toThrow(
      RangeError
    );
    expect(() => new FrameBudget({ smoothingHalfLifeMs: Number.NaN })).toThrow(
      RangeError
    );
  });

  it("is deterministic: identical frame sequences give identical output", () => {
    const sequence = [16, 17, 33, 50, 16, 16, 80, 12];
    const runs = [0, 1].map(() => {
      const budget = new FrameBudget({ smoothingHalfLifeMs: 100 });
      for (const frame of sequence) budget.recordFrame(frame);
      return { level: budget.level, ms: budget.smoothedFrameMs };
    });
    expect(runs[1].level).toBe(runs[0].level);
    expect(runs[1].ms).toBe(runs[0].ms);
  });
});
