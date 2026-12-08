import { describe, it, expect } from "vitest";
import { FixedTickClock, makeTickRate } from "../../src/sim/clock/index.js";
import {
  DEFAULT_NEED_CONFIG,
  accumulateNeeds,
  createNeedsAccumulator,
  type NeedKey,
} from "../../src/sim/needs/index.js";

const NEED_KEYS: readonly NeedKey[] = [
  "hunger",
  "thirst",
  "energy",
  "hygiene",
  "comfort",
  "social",
  "leisure",
];

const ZERO_NEEDS: Record<NeedKey, number> = {
  hunger: 0,
  thirst: 0,
  energy: 0,
  hygiene: 0,
  comfort: 0,
  social: 0,
  leisure: 0,
};

describe("needs accumulation", () => {
  it("each need rises at its configured rate per simulated second", () => {
    const dt = 10; // seconds
    const next = accumulateNeeds(ZERO_NEEDS, dt, DEFAULT_NEED_CONFIG);
    for (const key of NEED_KEYS) {
      expect(next[key]).toBeCloseTo(DEFAULT_NEED_CONFIG[key].rate * dt, 12);
    }
  });

  it("drives accumulation through FixedTickClock ticks", () => {
    const tickRate = makeTickRate(10); // 0.1 s per tick
    const dt = 1 / 10;
    const clock = new FixedTickClock(tickRate);
    const accumulate = createNeedsAccumulator(DEFAULT_NEED_CONFIG);

    let needs = { ...ZERO_NEEDS };
    const N_TICKS = 100; // 10 simulated seconds
    clock.resume();
    for (let i = 0; i < N_TICKS; i++) {
      clock.step();
      needs = accumulate(needs, dt);
    }
    expect(clock.currentTick).toBe(N_TICKS);

    const elapsed = N_TICKS * dt;
    for (const key of NEED_KEYS) {
      expect(needs[key]).toBeCloseTo(
        DEFAULT_NEED_CONFIG[key].rate * elapsed,
        12
      );
    }
  });

  it("clamps a need at its upper bound and never lets it rise further", () => {
    // A fast rate guarantees the bound is reached within one step.
    const fastConfig = {
      ...DEFAULT_NEED_CONFIG,
      hunger: { rate: 10, lower: 0, upper: 1 },
    };
    const oneTick = accumulateNeeds(ZERO_NEEDS, 1, fastConfig);
    expect(oneTick.hunger).toBe(1);
    const twoTicks = accumulateNeeds(oneTick, 1, fastConfig);
    expect(twoTicks.hunger).toBe(1);
  });

  it("never drives a need below its lower bound with a negative rate", () => {
    const decayConfig = {
      ...DEFAULT_NEED_CONFIG,
      thirst: { rate: -10, lower: 0, upper: 1 },
    };
    const needs = { ...ZERO_NEEDS, thirst: 0.5 };
    const next = accumulateNeeds(needs, 1, decayConfig);
    expect(next.thirst).toBe(0);
  });

  it("runs deterministically: identical inputs produce identical outputs", () => {
    const run = (): Record<NeedKey, number> => {
      const clock = new FixedTickClock(makeTickRate(20));
      const accumulate = createNeedsAccumulator(DEFAULT_NEED_CONFIG);
      let needs = { ...ZERO_NEEDS };
      for (let i = 0; i < 500; i++) {
        clock.step();
        needs = accumulate(needs, 1 / 20);
      }
      return needs;
    };
    expect(run()).toEqual(run());
  });

  it("does not mutate the input needs record", () => {
    const input = { ...ZERO_NEEDS };
    const snapshot = { ...input };
    accumulateNeeds(input, 60, DEFAULT_NEED_CONFIG);
    expect(input).toEqual(snapshot);
  });
});
