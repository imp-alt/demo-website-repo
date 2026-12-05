import { describe, it, expect } from "vitest";
import {
  FixedTickClock,
  makeTickRate,
} from "../../src/sim/clock/index.js";

describe("FixedTickClock", () => {
  it("starts paused with tick 0", () => {
    const clock = new FixedTickClock(makeTickRate(10));
    expect(clock.currentTick).toBe(0);
    expect(clock.state).toBe("paused");
    expect(clock.isRunning()).toBe(false);
  });

  it("resume sets state to running", () => {
    const clock = new FixedTickClock(makeTickRate(10));
    clock.resume();
    expect(clock.state).toBe("running");
    expect(clock.isRunning()).toBe(true);
  });

  it("pause sets state to paused and resets accumulator", () => {
    const clock = new FixedTickClock(makeTickRate(10));
    clock.resume();
    // Feed partial time (less than one tick duration = 0.1s)
    clock.update(0.05);
    expect(clock.currentTick).toBe(0);
    clock.pause();
    expect(clock.state).toBe("paused");
    expect(clock.isRunning()).toBe(false);
    // After resume, accumulator is reset — partial time is lost
    clock.resume();
    clock.update(0.05);
    expect(clock.currentTick).toBe(0);
  });

  it("step advances exactly one tick regardless of pause state", () => {
    const clock = new FixedTickClock(makeTickRate(10));
    // Paused — step still works
    clock.step();
    expect(clock.currentTick).toBe(1);
    clock.step();
    expect(clock.currentTick).toBe(2);
  });

  it("update fires ticks at the configured rate", () => {
    const clock = new FixedTickClock(makeTickRate(10));
    clock.resume();
    // 10 ticks/sec = 0.1s per tick; feed 0.5s = 5 ticks
    const fired = clock.update(0.5);
    expect(fired).toBe(5);
    expect(clock.currentTick).toBe(5);
  });

  it("update returns 0 when paused", () => {
    const clock = new FixedTickClock(makeTickRate(10));
    // Not resumed — paused
    const fired = clock.update(1.0);
    expect(fired).toBe(0);
    expect(clock.currentTick).toBe(0);
  });

  it("accumulator carries partial time between updates", () => {
    const clock = new FixedTickClock(makeTickRate(10));
    clock.resume();
    // Feed 0.15s: first update fires 1 tick (0.1s), leaves ~0.05s
    let fired = clock.update(0.15);
    expect(fired).toBe(1);
    expect(clock.currentTick).toBe(1);
    // Feed another 0.15s: accumulator has ~0.05 + 0.15 = ~0.20, fires 1 tick
    // (floating point: 0.05 + 0.15 = 0.1999... which after subtracting 0.1
    //  leaves 0.0999... < 0.1, so only 1 tick fires)
    fired = clock.update(0.15);
    expect(fired).toBe(1);
    expect(clock.currentTick).toBe(2);
  });

  it("onTick callback fires with correct tick id", () => {
    const clock = new FixedTickClock(makeTickRate(5));
    const ticks: number[] = [];
    clock.onTick((tick) => {
      ticks.push(tick);
    });
    clock.resume();
    clock.update(1.0); // 5 ticks at 5 Hz
    expect(ticks).toEqual([1, 2, 3, 4, 5]);
  });

  it("unsubscribe stops callback from firing", () => {
    const clock = new FixedTickClock(makeTickRate(5));
    const ticks: number[] = [];
    const unsub = clock.onTick((tick) => {
      ticks.push(tick);
    });
    clock.resume();
    clock.update(0.4); // 2 ticks
    expect(ticks).toEqual([1, 2]);
    unsub();
    clock.update(0.4); // 2 more ticks, but callback removed
    expect(ticks).toEqual([1, 2]);
    expect(clock.currentTick).toBe(4);
  });

  it("multiple callbacks all fire", () => {
    const clock = new FixedTickClock(makeTickRate(2));
    const a: number[] = [];
    const b: number[] = [];
    clock.onTick((t) => a.push(t));
    clock.onTick((t) => b.push(t));
    clock.resume();
    clock.update(1.0); // 2 ticks
    expect(a).toEqual([1, 2]);
    expect(b).toEqual([1, 2]);
  });
});