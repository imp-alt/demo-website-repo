import { describe, it, expect } from "vitest";
import { FixedTickClock, makeTickRate } from "../../src/sim/clock/index.js";
import { REAL_SECONDS_PER_SIM_DAY } from "../../src/sim/live-world.js";
import { DayNightSystem } from "../../src/render/daynight/daynight.js";
import {
  SimulationControls,
  SPEED_PRESETS,
} from "../../src/ui/controls/index.js";

interface Setup {
  readonly clock: FixedTickClock;
  readonly dayNight: DayNightSystem;
  readonly controls: SimulationControls;
  readonly ticks: number[];
}

function setup(ticksPerSecond = 10): Setup {
  const clock = new FixedTickClock(makeTickRate(ticksPerSecond));
  const dayNight = new DayNightSystem({
    secondsPerDay: REAL_SECONDS_PER_SIM_DAY,
    startHour: 14,
  });
  const controls = new SimulationControls(clock, dayNight);
  const ticks: number[] = [];
  clock.onTick((tick) => {
    ticks.push(tick);
  });
  return { clock, dayNight, controls, ticks };
}

describe("SimulationControls", () => {
  it("starts running and feeds the clock on advance", () => {
    const { clock, controls, ticks } = setup();
    expect(controls.isPaused).toBe(false);
    // 10 ticks/sec: 1s of frame time fires 10 ticks even though the clock
    // was never resumed directly — the controls keep it in sync.
    expect(controls.advance(1)).toBe(10);
    expect(clock.currentTick).toBe(10);
    expect(ticks).toHaveLength(10);
  });

  it("pause stops both clock ticks and day/night time", () => {
    const { clock, dayNight, controls } = setup();
    controls.advance(0.5); // 5 ticks
    expect(clock.currentTick).toBe(5);
    const hourAfterRun = dayNight.hour;
    expect(hourAfterRun).not.toBe(14);

    controls.pause();
    expect(controls.isPaused).toBe(true);
    expect(clock.state).toBe("paused");

    // A full second of frame time while paused changes nothing observable.
    expect(controls.advance(1)).toBe(0);
    expect(clock.currentTick).toBe(5);
    expect(dayNight.hour).toBe(hourAfterRun);
    expect(controls.scaledElapsed).toBe(0);
  });

  it("resume restarts ticks and day/night time", () => {
    const { clock, dayNight, controls } = setup();
    controls.pause();
    const hourFrozen = dayNight.hour;
    controls.advance(1);
    expect(clock.currentTick).toBe(0);

    controls.resume();
    expect(controls.isPaused).toBe(false);
    expect(controls.advance(0.5)).toBe(5);
    expect(clock.currentTick).toBe(5);
    expect(dayNight.hour).not.toBe(hourFrozen);
  });

  it("step while paused fires exactly one tick and its callback", () => {
    const { clock, ticks, controls } = setup();
    controls.pause();
    controls.advance(1); // Would have fired 10 ticks if not paused.
    expect(clock.currentTick).toBe(0);

    controls.step();
    expect(clock.currentTick).toBe(1);
    expect(ticks).toEqual([1]);

    controls.step();
    expect(clock.currentTick).toBe(2);
    expect(ticks).toEqual([1, 2]);
  });

  it("step advances day/night by one tick interval", () => {
    // The live world fires two ticks per real second; mirror that cadence.
    const { dayNight, controls } = setup(2);
    controls.pause();
    const before = dayNight.hour;
    controls.step();
    // One tick covers 1/2 s of the day/night base: 0.5 s * 24 h / 240 s
    // per day = 0.05 h of in-world time.
    expect(dayNight.hour - before).toBeCloseTo(0.05, 10);
  });

  it("a higher speed multiplier fires proportionally more ticks", () => {
    const single = setup();
    single.controls.setSpeed(1);
    const slowTicks = single.controls.advance(1);

    const fast = setup();
    fast.controls.setSpeed(4);
    const fastTicks = fast.controls.advance(1);

    expect(slowTicks).toBe(10);
    // The wrapped clock's binary-float accumulator can land one tick short
    // on exact multiples (4 - 40×0.1 < 0.1); allow that boundary jitter.
    expect(Math.abs(fastTicks - slowTicks * 4)).toBeLessThanOrEqual(1);
    expect(fastTicks).toBeGreaterThan(slowTicks);
    // The day/night cycle scales together with the clock.
    const expectedShift = (1 * 4 * 24) / REAL_SECONDS_PER_SIM_DAY;
    expect(fast.dayNight.hour).toBeCloseTo((14 + expectedShift) % 24, 6);
  });

  it("setSpeed rejects non-positive or non-finite multipliers", () => {
    const { controls } = setup();
    expect(() => controls.setSpeed(0)).toThrow(RangeError);
    expect(() => controls.setSpeed(-2)).toThrow(RangeError);
    expect(() => controls.setSpeed(Number.NaN)).toThrow(RangeError);
  });

  it("offers multiple speed presets including slower than real time", () => {
    expect(SPEED_PRESETS).toContain(0.5);
    expect(SPEED_PRESETS).toContain(1);
    expect(SPEED_PRESETS.length).toBeGreaterThanOrEqual(2);
  });

  it("setTimeOfDay jumps the hour and the derived lighting state", () => {
    const { dayNight, controls } = setup();
    expect(dayNight.hour).toBe(14);

    controls.setTimeOfDay(22);
    expect(controls.hour).toBe(22);
    expect(dayNight.getState().night).toBe(1); // Deep night.

    controls.setTimeOfDay(6);
    expect(dayNight.getState().night).toBeLessThan(1);

    // Out-of-range hours wrap into [0, 24).
    controls.setTimeOfDay(30);
    expect(controls.hour).toBeCloseTo(6, 10);
    controls.setTimeOfDay(-1);
    expect(controls.hour).toBeCloseTo(23, 10);
  });

  it("onChange notifies listeners on discrete state changes", () => {
    const { controls } = setup();
    let notifications = 0;
    const unsubscribe = controls.onChange(() => {
      notifications++;
    });

    controls.pause();
    controls.resume();
    controls.setSpeed(2);
    controls.setTimeOfDay(8);
    expect(notifications).toBe(4);

    // Continuous advancement is not a control change and stays silent.
    controls.advance(0.05);
    expect(notifications).toBe(4);

    unsubscribe();
    controls.pause();
    expect(notifications).toBe(4);
  });
});
