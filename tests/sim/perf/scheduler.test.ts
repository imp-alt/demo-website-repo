import { describe, it, expect } from "vitest";
import { CadenceScheduler } from "../../../src/sim/perf/scheduler.js";

function registerAll(scheduler: CadenceScheduler, count: number): string[] {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = `citizen-${String(i).padStart(2, "0")}`;
    scheduler.register(id);
    ids.push(id);
  }
  return ids;
}

describe("CadenceScheduler", () => {
  it("fires every entity exactly once per interval window", () => {
    const scheduler = new CadenceScheduler();
    scheduler.defineSystem("decision", 4);
    const ids = registerAll(scheduler, 12);

    // Two full windows of 4 ticks: each entity fires once per window.
    for (const windowStart of [0, 4]) {
      const fired = new Map<string, number>(ids.map((id) => [id, 0]));
      for (let tick = windowStart; tick < windowStart + 4; tick++) {
        for (const id of scheduler.dueEntities("decision", tick)) {
          fired.set(id, (fired.get(id) ?? 0) + 1);
        }
      }
      for (const id of ids) {
        expect(fired.get(id)).toBe(1);
      }
    }
  });

  it("runs everyone every tick when the interval is 1", () => {
    const scheduler = new CadenceScheduler();
    scheduler.defineSystem("movement", 1);
    const ids = registerAll(scheduler, 6);
    for (let tick = 0; tick < 10; tick++) {
      expect(scheduler.dueEntities("movement", tick)).toEqual(ids);
    }
  });

  it("keeps independent cadences for multi-frequency systems", () => {
    const scheduler = new CadenceScheduler();
    scheduler.defineSystem("movement", 1);
    scheduler.defineSystem("needs", 3);
    scheduler.defineSystem("decision", 5);
    const ids = registerAll(scheduler, 8);

    let movementTotal = 0;
    let needsTotal = 0;
    let decisionTotal = 0;
    for (let tick = 0; tick < 15; tick++) {
      movementTotal += scheduler.dueEntities("movement", tick).length;
      needsTotal += scheduler.dueEntities("needs", tick).length;
      decisionTotal += scheduler.dueEntities("decision", tick).length;
    }
    // 15 ticks over 8 entities: movement fires 15×8, needs 5×8, decision 3×8.
    expect(movementTotal).toBe(15 * 8);
    expect(needsTotal).toBe(5 * 8);
    expect(decisionTotal).toBe(3 * 8);
    expect(ids.every((id) => scheduler.shouldRun(id, "movement", 7))).toBe(
      true
    );
  });

  it("spreads staggered load instead of firing the whole population at once", () => {
    const scheduler = new CadenceScheduler();
    scheduler.defineSystem("decision", 4);
    registerAll(scheduler, 40);

    let maxBatch = 0;
    let total = 0;
    for (let tick = 0; tick < 4; tick++) {
      const batch = scheduler.dueEntities("decision", tick);
      maxBatch = Math.max(maxBatch, batch.length);
      total += batch.length;
    }
    // The window holds every entity exactly once, but no single tick takes
    // the whole population: hashed phases keep batches apart.
    expect(total).toBe(40);
    expect(maxBatch).toBeLessThan(40);
  });

  it("emits due entities in registration order", () => {
    const scheduler = new CadenceScheduler();
    scheduler.defineSystem("pulse", 1);
    scheduler.register("zeta");
    scheduler.register("alpha");
    scheduler.register("mid");
    expect(scheduler.dueEntities("pulse", 3)).toEqual(["zeta", "alpha", "mid"]);
  });

  it("produces identical schedules for identical configuration", () => {
    function buildSchedule(salt: string): string[][] {
      const scheduler = new CadenceScheduler({ salt });
      scheduler.defineSystem("decision", 3);
      scheduler.defineSystem("needs", 2);
      registerAll(scheduler, 10);
      const schedule: string[][] = [];
      for (let tick = 0; tick < 30; tick++) {
        schedule.push([
          ...scheduler.dueEntities("decision", tick),
          ...scheduler.dueEntities("needs", tick),
        ]);
      }
      return schedule;
    }
    expect(buildSchedule("city-a")).toEqual(buildSchedule("city-a"));
    // A different salt desynchronises the phases: at least one tick must
    // batch differently for the same ids.
    expect(buildSchedule("city-a")).not.toEqual(buildSchedule("city-b"));
  });

  it("stops firing removed entities and tolerates re-registration", () => {
    const scheduler = new CadenceScheduler();
    scheduler.defineSystem("decision", 1);
    registerAll(scheduler, 4);
    expect(scheduler.remove("citizen-00")).toBe(true);
    expect(scheduler.remove("citizen-00")).toBe(false);
    expect(scheduler.has("citizen-00")).toBe(false);
    expect(scheduler.shouldRun("citizen-00", "decision", 0)).toBe(false);
    for (let tick = 0; tick < 5; tick++) {
      expect(scheduler.dueEntities("decision", tick)).not.toContain(
        "citizen-00"
      );
    }
    // Registering twice does not duplicate the entry.
    scheduler.register("citizen-00");
    scheduler.register("citizen-00");
    expect(scheduler.dueEntities("decision", 2)).toContain("citizen-00");
    expect(
      scheduler.dueEntities("decision", 2).filter((id) => id === "citizen-00")
    ).toHaveLength(1);
  });

  it("rejects invalid systems, intervals, and ticks", () => {
    const scheduler = new CadenceScheduler();
    scheduler.defineSystem("ok", 2);
    expect(() => scheduler.defineSystem("", 2)).toThrow(/must not be empty/);
    expect(() => scheduler.defineSystem("zero", 0)).toThrow(RangeError);
    expect(() => scheduler.defineSystem("frac", 2.5)).toThrow(RangeError);
    expect(() => scheduler.dueEntities("missing", 0)).toThrow(/unknown system/);
    expect(() => scheduler.shouldRun("anyone", "missing", 0)).toThrow(
      /unknown system/
    );
    expect(() => scheduler.shouldRun("anyone", "ok", -1)).toThrow(RangeError);
    expect(() => scheduler.dueEntities("ok", 1.5)).toThrow(RangeError);
  });
});
