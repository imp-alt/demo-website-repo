import { describe, expect, it } from "vitest";
import {
  FOUNDATION_SINK_DEPTH,
  groundPlacement,
} from "../../src/buildings/foundation.js";
import type { BuildingPlacement } from "../../src/world/generation/types.js";

/** One placement fixture: a house footprint (4×4) at the given anchor. */
function houseAt(x: number, z: number): BuildingPlacement {
  return {
    id: "test-house",
    type: "house",
    position: { x, y: 0, z },
    orientation: 0,
    districtId: "d1",
  };
}

describe("building foundation grounding", () => {
  it("lifts flat-ground buildings to the terrain height with the plinth below grade", () => {
    const terrainHeight = 3;
    const heightAt = (): number => terrainHeight;
    const { liftY, plinth } = groundPlacement(houseAt(10, -4), heightAt);

    // Flat regression: every sample agrees, so the lift matches what the
    // old single-anchor lift produced.
    expect(liftY).toBeCloseTo(terrainHeight, 10);

    const geometry = plinth.geometry;
    expect(geometry).toBeDefined();
    const params = geometry.parameters as { height: number };
    // The plinth top sits just above the building base and its bottom sinks
    // a constant depth below the lowest sample (which equals every sample).
    const localBottom = plinth.position.y - params.height / 2;
    expect(localBottom).toBeLessThan(-FOUNDATION_SINK_DEPTH + 1e-9);
    expect(liftY + localBottom).toBeLessThan(terrainHeight);
  });

  it("lifts slope buildings to the lowest footprint sample so no corner floats", () => {
    // Plane tilting up along +X: a 4×4 house centred at the origin spans
    // x ∈ [-2, 2], so the lowest sample sits at x = -2.
    const heightAt = (x: number): number => x;
    const { liftY, plinth } = groundPlacement(houseAt(0, 0), heightAt);

    expect(liftY).toBeCloseTo(-2, 10);

    // The plinth bottom stays below the lowest sample in world space, so
    // the downhill side shows foundation instead of an empty gap.
    const params = plinth.geometry.parameters as { height: number };
    const worldBottom = liftY + (plinth.position.y - params.height / 2);
    expect(worldBottom).toBeLessThan(liftY - FOUNDATION_SINK_DEPTH + 1e-9);
  });

  it("is deterministic: identical inputs ground identically", () => {
    const heightAt = (x: number, z: number): number => 0.5 * x - 0.25 * z;
    const first = groundPlacement(houseAt(7, 3), heightAt);
    const second = groundPlacement(houseAt(7, 3), heightAt);

    expect(second.liftY).toBe(first.liftY);
    const a = first.plinth.geometry.parameters as Record<string, number>;
    const b = second.plinth.geometry.parameters as Record<string, number>;
    expect(b).toEqual(a);
    expect(second.plinth.position.toArray()).toEqual(
      first.plinth.position.toArray()
    );
  });
});
