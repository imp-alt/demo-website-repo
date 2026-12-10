import { describe, it, expect } from "vitest";
import { AdaptiveUpdatePolicy } from "../../../src/sim/adaptive/index.js";

/** Builds a distance map spreading ids across the three bands. */
function mixedDistances(countPerBand: number): Map<string, number> {
  const distances = new Map<string, number>();
  for (let i = 0; i < countPerBand; i += 1) {
    distances.set(`near-${i}`, 10 + i); // band 0: <= 50
    distances.set(`mid-${i}`, 60 + i); // band 1: 50 < d <= 150
    distances.set(`far-${i}`, 200 + i); // band 2: > 150
  }
  return distances;
}

describe("AdaptiveUpdatePolicy", () => {
  describe("band assignment", () => {
    it("maps distances to the geometry conventions' bands", () => {
      const policy = new AdaptiveUpdatePolicy();
      policy.setDistances(
        new Map([
          ["zero", 0],
          ["edge-near", 50],
          ["just-over", 50.1],
          ["middle", 100],
          ["edge-mid", 150],
          ["beyond", 150.1],
          ["huge", 10_000],
        ])
      );

      expect(policy.bandOf("zero")).toBe(0);
      expect(policy.bandOf("edge-near")).toBe(0);
      expect(policy.bandOf("just-over")).toBe(1);
      expect(policy.bandOf("middle")).toBe(1);
      expect(policy.bandOf("edge-mid")).toBe(1);
      expect(policy.bandOf("beyond")).toBe(2);
      expect(policy.bandOf("huge")).toBe(2);
    });

    it("clamps negative distances into the near band", () => {
      const policy = new AdaptiveUpdatePolicy();
      policy.setDistances(new Map([["behind", -25]]));
      expect(policy.bandOf("behind")).toBe(0);
    });

    it("honors custom thresholds", () => {
      const policy = new AdaptiveUpdatePolicy({
        nearMaxDistance: 10,
        midMaxDistance: 20,
      });
      policy.setDistances(
        new Map([
          ["a", 10],
          ["b", 15],
          ["c", 25],
        ])
      );
      expect(policy.bandOf("a")).toBe(0);
      expect(policy.bandOf("b")).toBe(1);
      expect(policy.bandOf("c")).toBe(2);
    });

    it("reports null band for entities without a distance", () => {
      const policy = new AdaptiveUpdatePolicy();
      policy.setDistances(new Map([["known", 10]]));
      expect(policy.bandOf("unknown")).toBeNull();
      expect(policy.has("unknown")).toBe(false);
    });
  });

  describe("reduced-frequency updates for distant entities", () => {
    const TICKS = 60;
    const INTERVALS: readonly [number, number, number] = [1, 2, 4];

    it("runs near entities every tick and distant ones strictly less often", () => {
      const policy = new AdaptiveUpdatePolicy({ intervals: INTERVALS });
      policy.setDistances(mixedDistances(10));

      const runs = new Map<string, number[]>();
      const lastRun = new Map<string, number>();
      for (let tick = 0; tick < TICKS; tick += 1) {
        for (const id of policy.dueEntities(tick)) {
          runs.set(id, [...(runs.get(id) ?? []), tick]);
          lastRun.set(id, tick);
        }
      }

      const countOf = (prefix: string): number =>
        [...runs.entries()]
          .filter(([id]) => id.startsWith(prefix))
          .reduce((sum, [, ticks]) => sum + ticks.length, 0);

      // Near: full cadence. Mid and far: materially reduced, ordered.
      expect(countOf("near-")).toBe(10 * TICKS);
      expect(countOf("mid-")).toBeLessThan(10 * TICKS);
      expect(countOf("far-")).toBeLessThan(countOf("mid-"));
      // Each reduced band fires about every interval ticks.
      expect(countOf("mid-")).toBeGreaterThan((10 * TICKS) / 3);
      expect(countOf("far-")).toBeGreaterThan((10 * TICKS) / 6);
    });

    it("fires each reduced entity exactly once per its interval window", () => {
      const policy = new AdaptiveUpdatePolicy({ intervals: INTERVALS });
      policy.setDistances(mixedDistances(3));

      const gaps = new Map<string, number[]>();
      const lastRun = new Map<string, number>();
      for (let tick = 0; tick < TICKS; tick += 1) {
        for (const id of policy.dueEntities(tick)) {
          const previous = lastRun.get(id);
          if (previous !== undefined) {
            gaps.set(id, [...(gaps.get(id) ?? []), tick - previous]);
          }
          lastRun.set(id, tick);
        }
      }

      for (const [id, idGaps] of gaps) {
        const expected = policy.cadenceOf(id);
        if (expected > 1) {
          for (const gap of idGaps) {
            // Consecutive updates are exactly one interval apart: the
            // schedule never clusters and never leaves a longer hole.
            expect(gap).toBe(expected);
          }
        }
      }
      // Every tracked entity with interval > 1 actually fired.
      for (const prefix of ["mid-", "far-"]) {
        const fired = [...gaps.keys()].filter((id) => id.startsWith(prefix));
        expect(fired.length).toBe(3);
      }
    });

    it("moves entities between bands when their distances change", () => {
      const policy = new AdaptiveUpdatePolicy();
      policy.setDistances(new Map([["walker", 400]]));
      expect(policy.cadenceOf("walker")).toBe(4);

      policy.setDistances(new Map([["walker", 5]]));
      expect(policy.bandOf("walker")).toBe(0);
      expect(policy.cadenceOf("walker")).toBe(1);
    });

    it("never defers an entity whose distance is unknown", () => {
      const policy = new AdaptiveUpdatePolicy();
      policy.setDistances(mixedDistances(1));
      // Fail-open: without a measurement nothing is skipped.
      expect(policy.shouldRun("unmeasured", 3)).toBe(true);
      // But due queries only cover tracked entities.
      expect(policy.dueEntities(3)).not.toContain("unmeasured");
    });
  });

  describe("determinism", () => {
    it("produces identical due sequences for identical configs and feeds", () => {
      const distances = mixedDistances(6);
      const sequenceOf = (): number[][] => {
        const policy = new AdaptiveUpdatePolicy({ salt: "city" });
        const sequence: number[][] = [];
        for (let tick = 0; tick < 40; tick += 1) {
          if (tick % 5 === 0) {
            policy.setDistances(distances);
          }
          sequence.push([...policy.dueEntities(tick)]);
        }
        return sequence;
      };

      expect(sequenceOf()).toEqual(sequenceOf());
    });

    it("desynchronises staggers between different salts", () => {
      // A mid-band entity fires on one residue class mod the band interval;
      // two salts place different entities on different residues, which is
      // what spreads reduced-frequency work across consecutive ticks.
      const firingTicks = (salt: string, entityId: string): number[] => {
        const policy = new AdaptiveUpdatePolicy({ salt });
        policy.setDistances(new Map([[entityId, 100]])); // band 1: interval 2
        const ticks: number[] = [];
        for (let tick = 0; tick < 8; tick += 1) {
          if (policy.shouldRun(entityId, tick)) {
            ticks.push(tick);
          }
        }
        return ticks;
      };

      const alpha = firingTicks("alpha", "citizen-7");
      const gamma = firingTicks("gamma", "citizen-7");
      // Each schedule fires on exactly one residue class mod the interval:
      // half the window, evenly spaced. The two salts land on opposite
      // residues here, which is how staggered systems interleave.
      expect(alpha).toEqual([0, 2, 4, 6]);
      expect(gamma).toEqual([1, 3, 5, 7]);
      // Same config twice stays identical.
      expect(firingTicks("alpha", "citizen-7")).toEqual(alpha);
    });
  });

  describe("input validation", () => {
    it("rejects nonsensical band layouts and intervals", () => {
      expect(() => new AdaptiveUpdatePolicy({ nearMaxDistance: 0 })).toThrow(
        RangeError
      );
      expect(
        () =>
          new AdaptiveUpdatePolicy({
            nearMaxDistance: 100,
            midMaxDistance: 100,
          })
      ).toThrow(RangeError);
      expect(() => new AdaptiveUpdatePolicy({ intervals: [1, 0, 4] })).toThrow(
        RangeError
      );
      expect(
        () => new AdaptiveUpdatePolicy({ intervals: [1, 2.5, 4] })
      ).toThrow(RangeError);
    });

    it("rejects negative fractional ticks in shouldRun", () => {
      const policy = new AdaptiveUpdatePolicy();
      policy.setDistances(new Map([["a", 10]]));
      expect(() => policy.shouldRun("a", -1)).toThrow(RangeError);
      expect(() => policy.shouldRun("a", 1.5)).toThrow(RangeError);
    });
  });
});
