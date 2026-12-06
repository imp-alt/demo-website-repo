import { describe, it, expect } from "vitest";
import { runHeadless } from "../helpers/headless-harness.js";
import { assertDeterministic } from "../helpers/determinism.js";

describe("Determinism", () => {
  it("same tick rate and count produce identical results", () => {
    assertDeterministic(10, 100);
  });

  it("determinism holds across different tick rates", () => {
    assertDeterministic(1, 50);
    assertDeterministic(60, 200);
    assertDeterministic(120, 300);
  });

  it("determinism holds for large tick counts", () => {
    assertDeterministic(10, 1000);
  });

  it("runHeadless produces expected final tick and elapsed count", () => {
    const result = runHeadless(10, 50);
    expect(result.finalTick).toBe(50);
    expect(result.ticksElapsed).toBe(50);
  });

  it("two independent runs produce structurally equal results", () => {
    const r1 = runHeadless(30, 120);
    const r2 = runHeadless(30, 120);
    expect(r1).toStrictEqual(r2);
  });
});
