import { describe, it, expect } from "vitest";
import {
  ActivityHistoryTracker,
  DEFAULT_MAX_ENTRIES_PER_CITIZEN,
  type ActivityRecord,
} from "../../src/sim/history/index.js";

describe("ActivityHistoryTracker", () => {
  it("records an activity and reads it back for that citizen", () => {
    const tracker = new ActivityHistoryTracker();

    const record = tracker.record("citizen-1", "eat", 12, "restaurant-b");
    expect(record).toEqual({
      citizenId: "citizen-1",
      activityId: "eat",
      buildingId: "restaurant-b",
      time: 12,
    });

    expect(tracker.hasHistory("citizen-1")).toBe(true);
    expect(tracker.recent("citizen-1")).toEqual([record]);
  });

  it("returns records newest first", () => {
    const tracker = new ActivityHistoryTracker();
    tracker.record("citizen-1", "eat", 1);
    tracker.record("citizen-1", "work", 2);
    tracker.record("citizen-1", "sleep", 3);

    expect(tracker.recent("citizen-1").map((r) => r.activityId)).toEqual([
      "sleep",
      "work",
      "eat",
    ]);
  });

  it("keeps one citizen's log out of another citizen's history", () => {
    const tracker = new ActivityHistoryTracker();
    tracker.record("citizen-1", "eat", 1);

    expect(tracker.hasHistory("citizen-2")).toBe(false);
    expect(tracker.recent("citizen-2")).toEqual([]);
    expect(tracker.recent("citizen-1")).toHaveLength(1);
  });

  it("bounds memory: recording beyond the cap evicts the oldest records", () => {
    const tracker = new ActivityHistoryTracker(3);

    for (let i = 1; i <= 10; i++) {
      tracker.record("citizen-1", "eat", i);
    }

    const recent = tracker.recent("citizen-1");
    expect(recent).toHaveLength(3);
    expect(tracker.historySize("citizen-1")).toBe(3);
    // The three newest records survive; the seven oldest are evicted.
    expect(recent.map((r) => r.time)).toEqual([10, 9, 8]);
    expect(recent.map((r) => r.activityId)).toEqual(["eat", "eat", "eat"]);
  });

  it("evicts per citizen, not globally", () => {
    const tracker = new ActivityHistoryTracker(2);
    for (let i = 1; i <= 5; i++) {
      tracker.record("citizen-1", "eat", i);
      tracker.record("citizen-2", "work", i);
    }

    expect(tracker.recent("citizen-1").map((r) => r.time)).toEqual([5, 4]);
    expect(tracker.recent("citizen-2").map((r) => r.time)).toEqual([5, 4]);
  });

  it("honors an optional read limit and returns a detached copy", () => {
    const tracker = new ActivityHistoryTracker();
    for (let i = 1; i <= 5; i++) {
      tracker.record("citizen-1", "eat", i);
    }

    expect(tracker.recent("citizen-1", 2).map((r) => r.time)).toEqual([5, 4]);
    expect(tracker.recent("citizen-1", 99)).toHaveLength(5);
    expect(tracker.recent("citizen-1", 0)).toEqual([]);

    // Mutating the returned array must not affect the tracker's log.
    const recent = tracker.recent("citizen-1") as ActivityRecord[];
    recent.length = 0;
    expect(tracker.historySize("citizen-1")).toBe(5);
  });

  it("refuses a non-positive or non-integer cap", () => {
    expect(() => new ActivityHistoryTracker(0)).toThrow(RangeError);
    expect(() => new ActivityHistoryTracker(-1)).toThrow(RangeError);
    expect(() => new ActivityHistoryTracker(2.5)).toThrow(RangeError);
  });

  it("defaults to a sane cap that still bounds memory", () => {
    const tracker = new ActivityHistoryTracker();
    const total = DEFAULT_MAX_ENTRIES_PER_CITIZEN + 20;

    for (let i = 1; i <= total; i++) {
      tracker.record("citizen-1", "rest", i);
    }

    expect(tracker.recent("citizen-1")).toHaveLength(
      DEFAULT_MAX_ENTRIES_PER_CITIZEN
    );
    expect(tracker.recent("citizen-1")[0].time).toBe(total);
    expect(tracker.recent("citizen-1", 1)[0].time).toBe(total);
  });
});
