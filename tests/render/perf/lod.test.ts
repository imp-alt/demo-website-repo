import { describe, it, expect } from "vitest";
import { selectLodTier } from "../../../src/render/perf/lod.js";

// The bands pinned by docs/renderer-contract-adjacent geometry conventions:
// LOD 0 covers 0–50 units, LOD 1 covers 50–150, LOD 2 starts beyond 150.
describe("selectLodTier", () => {
  it("returns tier 0 for close distances", () => {
    expect(selectLodTier(0)).toBe(0);
    expect(selectLodTier(12.5)).toBe(0);
    expect(selectLodTier(49.9)).toBe(0);
  });

  it("assigns band edges to the nearer, more detailed tier", () => {
    expect(selectLodTier(50)).toBe(0);
    expect(selectLodTier(150)).toBe(1);
  });

  it("returns tier 1 between the two thresholds", () => {
    expect(selectLodTier(50.1)).toBe(1);
    expect(selectLodTier(100)).toBe(1);
    expect(selectLodTier(149.9)).toBe(1);
  });

  it("returns tier 2 beyond the outer threshold", () => {
    expect(selectLodTier(150.1)).toBe(2);
    expect(selectLodTier(1000)).toBe(2);
  });

  it("clamps negative distances to tier 0", () => {
    expect(selectLodTier(-5)).toBe(0);
  });
});
