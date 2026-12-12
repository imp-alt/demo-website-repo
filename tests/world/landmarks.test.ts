import { describe, expect, it } from "vitest";
import {
  generateCity,
  toNavGraph,
} from "../../src/world/generation/generate.js";
import {
  footprintsOverlap,
  footprintBox,
} from "../../src/world/generation/placement.js";
import { SCALE_CITY_DEFINITION } from "../../src/sim/population.js";
import { findNearestNode, findPath } from "../../src/nav/pathfinding.js";
import {
  createMonument,
  monumentDesignFor,
} from "../../src/buildings/monument.js";
import { MONUMENT_DESIGNS } from "../../src/buildings/monument-types.js";
import {
  createPlacementMesh,
  varyPlacementMesh,
} from "../../src/buildings/placement-meshes.js";
import type { GeneratedCity } from "../../src/world/generation/types.js";
import { SETTLEMENT_PROFILES } from "../../src/world/settlements/profiles.js";

/** Seeds swept for landmark robustness; 424242 is the shipped default. */
const SEEDS = [424242, 7, 12345, 99];

/** The building kinds that count as landmarks for this card. */
const LANDMARK_TYPES: readonly string[] = ["monument", "ferris-wheel", "zoo"];

function isLandmark(type: string): boolean {
  return LANDMARK_TYPES.includes(type);
}

/** Landmark placements owned by one settlement, via district ownership. */
function landmarksOf(city: GeneratedCity, settlementId: string) {
  const settlement = (city.settlements ?? []).find(
    (candidate) => candidate.id === settlementId
  );
  if (settlement === undefined) {
    throw new Error(`Settlement "${settlementId}" not found`);
  }
  return city.buildings.filter(
    (building) =>
      settlement.districtIds.includes(building.districtId) &&
      isLandmark(building.type)
  );
}

describe("landmark generation", () => {
  it("keeps landmark layouts deterministic for a seed", () => {
    const first = generateCity(424242, SCALE_CITY_DEFINITION);
    const second = generateCity(424242, SCALE_CITY_DEFINITION);
    expect(second).toEqual(first);

    const landmarks = first.buildings.filter((building) =>
      isLandmark(building.type)
    );
    expect(landmarks.length).toBeGreaterThan(0);
  });

  it("never overlaps any two placed buildings, landmarks included", () => {
    for (const seed of SEEDS) {
      const city = generateCity(seed, SCALE_CITY_DEFINITION);
      const boxes = city.buildings.map((building) =>
        footprintBox(building.position, building.type, building.orientation)
      );
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          expect(
            footprintsOverlap(boxes[i], boxes[j]),
            `seed ${String(seed)}: buildings ${String(i)} and ${String(j)} overlap`
          ).toBe(false);
        }
      }
    }
  });

  it("selects at least three distinct monument designs across seeds", () => {
    // Design selection itself spreads across every design in the list.
    const viaSelection = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      viaSelection.add(monumentDesignFor(seed * 7919));
    }
    expect(viaSelection.size).toBeGreaterThanOrEqual(3);
    for (const design of viaSelection) {
      expect(MONUMENT_DESIGNS).toContain(design);
    }

    // Entities built from varied seeds expose the same diversity, so the
    // rendered monuments differ, not just the selector.
    const viaEntities = new Set<string>();
    for (let index = 0; index < 60; index++) {
      const monument = createMonument(
        `monument-${index}`,
        { x: 0, y: 0, z: 0 },
        30,
        (index + 1) * 104729
      );
      viaEntities.add(monument.design);
    }
    expect(viaEntities.size).toBeGreaterThanOrEqual(3);
  });

  it("gives every settlement whose plan hosts landmarks at least one", () => {
    for (const seed of SEEDS) {
      const city = generateCity(seed, SCALE_CITY_DEFINITION);
      const settlements = city.settlements ?? [];
      expect(settlements.length).toBeGreaterThan(0);
      let hostingCount = 0;
      for (const settlement of settlements) {
        const plan = SETTLEMENT_PROFILES[settlement.type].landmarkPlan ?? [];
        const owned = landmarksOf(city, settlement.id);
        if (plan.length > 0) {
          hostingCount += 1;
          expect(
            owned.length,
            `settlement "${settlement.id}" has no landmark at seed ${String(seed)}`
          ).toBeGreaterThan(0);
        } else {
          // A tier without a landmark plan keeps its composition contract:
          // villages stay cottages plus fields.
          expect(
            owned,
            `settlement "${settlement.id}" grew an unplanned landmark`
          ).toEqual([]);
        }
      }
      expect(hostingCount).toBeGreaterThan(0);
    }
  });

  it("connects every landmark entrance to its settlement centre", () => {
    for (const seed of SEEDS) {
      const city = generateCity(seed, SCALE_CITY_DEFINITION);
      const graph = toNavGraph(city);
      for (const settlement of city.settlements ?? []) {
        const centre = {
          x: (settlement.bounds.minX + settlement.bounds.maxX) / 2,
          y: 0,
          z: (settlement.bounds.minZ + settlement.bounds.maxZ) / 2,
        };
        const centreNode = findNearestNode(graph, centre);
        expect(centreNode).not.toBeNull();
        for (const landmark of landmarksOf(city, settlement.id)) {
          const path = findPath(
            graph,
            centreNode as string,
            `${landmark.id}-entry`,
            { cacheScope: `landmarks-${String(seed)}` }
          );
          expect(
            path,
            `landmark "${landmark.id}" unreachable from "${settlement.id}"`
          ).not.toBeNull();
        }
      }
    }
  });

  it("builds and varies a mesh for every landmark kind without throwing", () => {
    const position = { x: 10, y: 0, z: -4 };
    for (const type of LANDMARK_TYPES) {
      const placement = {
        id: `mesh-${type}`,
        type,
        position,
        orientation: 0,
        districtId: "green-quarter",
      };
      const mesh = createPlacementMesh(placement);
      expect(mesh.children.length).toBeGreaterThan(0);
      varyPlacementMesh(mesh, placement, "park");
      // Re-varying must stay stable: no stacked props from a second pass.
      varyPlacementMesh(mesh, placement, "park");
    }
  });
});
