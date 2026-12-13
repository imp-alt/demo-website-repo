import { describe, expect, it } from "vitest";
import { generateCity } from "../../src/world/generation/generate.js";
import type {
  GeneratedCity,
  WorldDefinition,
} from "../../src/world/generation/types.js";
import { SCALE_CITY_DEFINITION } from "../../src/sim/population.js";
import { buildSettlementLinks } from "../../src/world/settlements/links.js";
import { MIN_SETTLEMENTS } from "../../src/world/settlements/index.js";
import type { GeneratedSettlement } from "../../src/world/settlements/types.js";

/** Seeds swept for placement robustness, including the shipped default. */
const SEEDS = [424242, 7, 12345, 99, 2024, 31];

/** Buildings-per-10k-square-units attributed to each settlement. */
function densityBySettlement(city: GeneratedCity): Map<string, number> {
  const ownerOfDistrict = new Map<string, string>();
  for (const settlement of city.settlements ?? []) {
    for (const districtId of settlement.districtIds) {
      ownerOfDistrict.set(districtId, settlement.id);
    }
  }
  const counts = new Map<string, number>();
  for (const building of city.buildings) {
    const id = ownerOfDistrict.get(building.districtId);
    if (id === undefined) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const densities = new Map<string, number>();
  for (const settlement of city.settlements ?? []) {
    const area =
      (settlement.bounds.maxX - settlement.bounds.minX) *
      (settlement.bounds.maxZ - settlement.bounds.minZ);
    densities.set(
      settlement.id,
      ((counts.get(settlement.id) ?? 0) / area) * 10000
    );
  }
  return densities;
}

describe("multi-settlement world generation", () => {
  // Each iteration regenerates a full 1200×1200 world, so this body needs
  // far more headroom than the default per-test ceiling.
  it("places at least two settlements with distinct population targets", () => {
    for (const seed of SEEDS) {
      const city = generateCity(seed, SCALE_CITY_DEFINITION);
      const settlements = city.settlements ?? [];
      expect(settlements.length).toBeGreaterThanOrEqual(MIN_SETTLEMENTS);
      const targets = settlements.map((s) => s.populationTarget);
      expect(new Set(targets).size).toBe(targets.length);
      // Regions never share a block, and every owned block is accounted for.
      const ownedCells = new Set<string>();
      for (const settlement of settlements) {
        const { minRow, maxRow, minCol, maxCol } = settlement.blockRange;
        for (let row = minRow; row <= maxRow; row++) {
          for (let col = minCol; col <= maxCol; col++) {
            const key = `${row}:${col}`;
            expect(ownedCells.has(key)).toBe(false);
            ownedCells.add(key);
          }
        }
      }
    }
  }, 60_000);

  // As above: seven full-world regenerations in one body.
  it("keeps the city measurably denser than the outlying settlements", () => {
    for (const seed of SEEDS) {
      const city = generateCity(seed, SCALE_CITY_DEFINITION);
      const settlements = (city.settlements ?? []).filter(
        (s) => s.type === "city"
      );
      expect(settlements).toHaveLength(1);
      const capital = settlements[0];
      const densities = densityBySettlement(city);
      const cityDensity = densities.get(capital.id)!;
      expect(cityDensity).toBeGreaterThan(0);
      for (const other of city.settlements ?? []) {
        if (other.id === capital.id) continue;
        expect(cityDensity).toBeGreaterThan(densities.get(other.id)!);
      }
    }
    // On the shipped default world the gap is wide, not a rounding error.
    const city = generateCity(424242, SCALE_CITY_DEFINITION);
    const densities = densityBySettlement(city);
    const byType = new Map((city.settlements ?? []).map((s) => [s.type, s.id]));
    const capitalDensity = densities.get(byType.get("city")!)!;
    for (const tier of ["town", "village"] as const) {
      expect(capitalDensity).toBeGreaterThanOrEqual(
        densities.get(byType.get(tier)!)! * 1.5
      );
    }
  }, 60_000);

  it("gives every settlement a district mix appropriate to its size", () => {
    const city = generateCity(424242, SCALE_CITY_DEFINITION);
    const districtById = new Map(
      city.districts.map((district) => [district.id, district])
    );
    const kindsOf = (settlement: GeneratedSettlement): string[] =>
      settlement.districtIds.map((id) => districtById.get(id)!.kind);

    const byType = new Map<string, GeneratedSettlement>();
    for (const settlement of city.settlements ?? []) {
      byType.set(settlement.type, settlement);
    }

    // Village: a handful of houses plus farmland — plus the one rail
    // station the generator plants to anchor the settlement.
    const village = byType.get("village")!;
    expect(kindsOf(village).sort()).toEqual(["industrial", "residential"]);
    const villageBuildings = city.buildings.filter((b) =>
      village.districtIds.includes(b.districtId)
    );
    expect(villageBuildings.some((b) => b.type === "farm")).toBe(true);
    expect(
      villageBuildings.every(
        (b) => b.type === "house" || b.type === "farm" || b.type === "station"
      )
    ).toBe(true);
    expect(villageBuildings.filter((b) => b.type === "station")).toHaveLength(
      1
    );

    // Town: houses, a shop, and a school.
    const town = byType.get("town")!;
    expect(kindsOf(town).sort()).toEqual([
      "commercial",
      "public",
      "residential",
    ]);
    const townTypes = new Set(
      city.buildings
        .filter((b) => town.districtIds.includes(b.districtId))
        .map((b) => b.type)
    );
    expect(townTypes.has("house")).toBe(true);
    expect(
      [...townTypes].some((t) => t === "grocery" || t === "restaurant")
    ).toBe(true);
    expect(townTypes.has("school")).toBe(true);

    // City: the full five-kind mix.
    const capital = byType.get("city")!;
    expect(new Set(kindsOf(capital))).toEqual(
      new Set(["residential", "commercial", "industrial", "park", "public"])
    );
  });

  it("links every pair of settlements over the road network", () => {
    for (const seed of SEEDS) {
      const city = generateCity(seed, SCALE_CITY_DEFINITION);
      const links = buildSettlementLinks(city);
      const settlements = city.settlements ?? [];
      const expectedPairs = (settlements.length * (settlements.length - 1)) / 2;
      expect(links).toHaveLength(expectedPairs);
      for (const link of links) {
        expect(link.hops).toBeGreaterThan(0);
        expect(Number.isFinite(link.distance)).toBe(true);
        expect(link.distance).toBeGreaterThan(0);
      }
    }
  }, 60_000);

  it("rebuilds an identical settlement layout from the same seed", () => {
    const first = generateCity(424242, SCALE_CITY_DEFINITION);
    const second = generateCity(424242, SCALE_CITY_DEFINITION);
    expect(second.settlements).toEqual(first.settlements);
    expect(second).toEqual(first);
  });

  it("leaves single-city definitions on the unchanged legacy path", () => {
    const legacy: WorldDefinition = {
      id: "legacy-probe",
      name: "Legacy Probe",
      map: { width: 200, depth: 200 },
      grid: { columns: 4, rows: 4, blockSize: 40, roadWidth: 8, jitterMax: 2 },
      districts: [
        {
          id: "only-district",
          kind: "residential",
          buildingTypes: ["house"],
          buildingsPerBlock: 1,
        },
      ],
    };
    const city = generateCity(11, legacy);
    expect("settlements" in city).toBe(false);
    expect(city.blocks.every((block) => !("settlementId" in block))).toBe(true);
  });
});
