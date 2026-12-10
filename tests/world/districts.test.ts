import { describe, it, expect } from "vitest";
import defaultCity from "../../src/world/generation/definitions/default-city.json";
import type { WorldDefinition } from "../../src/world/generation/types.js";
import { generateCity } from "../../src/world/generation/generate.js";
import { createRng } from "../../src/world/generation/rng.js";
import { assignBlocksToDistricts } from "../../src/world/districts/partition.js";
import {
  DISTRICT_KINDS,
  DISTRICT_PROFILES,
  validateProfile,
} from "../../src/world/districts/profiles.js";
import {
  activitiesAtHour,
  activityLevelAt,
  closedCandidateIds,
  isOpenAt,
  normalizeHour,
} from "../../src/world/districts/activity.js";
import type { DistrictKind } from "../../src/world/districts/types.js";

const definition = defaultCity as unknown as WorldDefinition;

/** True when every cell of `cells` is reachable from the first via 4-adjacency. */
function isContiguous(
  cells: readonly number[],
  rows: number,
  cols: number
): boolean {
  const set = new Set(cells);
  const start = cells[0];
  const seen = new Set<number>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const index = queue.pop()!;
    const row = Math.floor(index / cols);
    const col = index % cols;
    const neighbours: number[] = [];
    if (row > 0) neighbours.push(index - cols);
    if (row < rows - 1) neighbours.push(index + cols);
    if (col > 0) neighbours.push(index - 1);
    if (col < cols - 1) neighbours.push(index + 1);
    for (const next of neighbours) {
      if (set.has(next) && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen.size === set.size;
}

describe("district profiles", () => {
  it("covers every kind exactly once with a full-day schedule", () => {
    expect(Object.keys(DISTRICT_PROFILES).sort()).toEqual(
      [...DISTRICT_KINDS].sort()
    );
    for (const kind of DISTRICT_KINDS) {
      expect(() => validateProfile(DISTRICT_PROFILES[kind])).not.toThrow();
    }
  });

  it("gives each kind a distinct day/night pattern", () => {
    // Commercial trade runs mid-morning but the streets are shut at 02:00,
    // while residential homes stay open through the night.
    expect(isOpenAt("commercial", 10)).toBe(true);
    expect(isOpenAt("commercial", 2)).toBe(false);
    expect(isOpenAt("residential", 2)).toBe(true);

    // Industrial shifts burn through the small hours, unlike the shops.
    expect(activityLevelAt("industrial", 2)).toBeGreaterThan(
      activityLevelAt("commercial", 2)
    );

    // Parks peak in the afternoon and lock their gates overnight;
    // civic counters run business hours and go dark in the evening.
    expect(activityLevelAt("park", 14)).toBe(1);
    expect(isOpenAt("park", 2)).toBe(false);
    expect(isOpenAt("public", 10)).toBe(true);
    expect(isOpenAt("public", 20)).toBe(false);

    // Residential life peaks in the evening, not the middle of the night.
    expect(activityLevelAt("residential", 20)).toBeGreaterThan(
      activityLevelAt("residential", 3)
    );
  });

  it("folds any hour into the day and snapshots every kind at once", () => {
    expect(normalizeHour(24)).toBe(0);
    expect(normalizeHour(-1)).toBe(23);
    expect(normalizeHour(26.5)).toBe(2.5);
    expect(() => normalizeHour(Number.NaN)).toThrow(/finite hour/);

    const snapshot = activitiesAtHour(10);
    expect(snapshot.map((entry) => entry.kind).sort()).toEqual(
      [...DISTRICT_KINDS].sort()
    );
    for (const entry of snapshot) {
      expect(entry.level).toBeGreaterThanOrEqual(0);
      expect(entry.level).toBeLessThanOrEqual(1);
      expect(typeof entry.open).toBe("boolean");
    }
  });

  it("names the buildings whose district is closed at an hour", () => {
    const candidates = [
      { id: "home", districtKind: "residential" as DistrictKind },
      { id: "shop", districtKind: "commercial" as DistrictKind },
      { id: "hall", districtKind: "public" as DistrictKind },
    ];

    expect(closedCandidateIds(candidates, 2)).toEqual(["shop", "hall"]);
    expect(closedCandidateIds(candidates, 10)).toEqual([]);
  });
});

describe("district partition", () => {
  const rows = 4;
  const cols = 4;
  const districts = 5;

  it("assigns the same partition for the same seed", () => {
    const first = assignBlocksToDistricts(rows, cols, districts, createRng(7));
    const second = assignBlocksToDistricts(rows, cols, districts, createRng(7));
    expect(second).toEqual(first);
  });

  it("produces different partitions for different seeds", () => {
    const one = assignBlocksToDistricts(rows, cols, districts, createRng(1));
    const two = assignBlocksToDistricts(rows, cols, districts, createRng(2));
    expect(two).not.toEqual(one);
  });

  it("gives every district contiguous blocks and covers the grid", () => {
    const owner = assignBlocksToDistricts(rows, cols, districts, createRng(11));

    expect(owner).toHaveLength(rows * cols);
    const byDistrict = new Map<number, number[]>();
    for (let index = 0; index < owner.length; index++) {
      const district = owner[index];
      expect(district).toBeGreaterThanOrEqual(0);
      expect(district).toBeLessThan(districts);
      const cells = byDistrict.get(district) ?? [];
      cells.push(index);
      byDistrict.set(district, cells);
    }

    expect(byDistrict.size).toBe(districts);
    for (const cells of byDistrict.values()) {
      expect(isContiguous(cells, rows, cols)).toBe(true);
    }
  });

  it("refuses grids or district counts it cannot tile", () => {
    expect(() => assignBlocksToDistricts(2, 2, 5, createRng(1))).toThrow(
      /between 1 and the number of blocks/
    );
    expect(() => assignBlocksToDistricts(0, 2, 1, createRng(1))).toThrow(
      /integer rows and cols/
    );
  });
});

describe("generated city districts", () => {
  it("materialises all five kinds as coherent neighbourhoods", () => {
    const city = generateCity(42, definition);

    const kinds = new Set(city.districts.map((district) => district.kind));
    expect([...kinds].sort()).toEqual([...DISTRICT_KINDS].sort());

    // Every block belongs to a generated district, and neighbouring blocks
    // of the same district stay edge-adjacent on the map.
    const districtIds = new Set(city.districts.map((d) => d.id));
    const gridRows = definition.grid.rows - 1;
    const gridCols = definition.grid.columns - 1;
    const ownerAt = new Map<string, string>();
    for (const block of city.blocks) {
      expect(districtIds.has(block.districtId)).toBe(true);
      ownerAt.set(`${block.row},${block.column}`, block.districtId);
    }
    expect(ownerAt.size).toBe(gridRows * gridCols);

    const byDistrict = new Map<string, typeof city.blocks>();
    for (const block of city.blocks) {
      const cells = byDistrict.get(block.districtId) ?? [];
      cells.push(block);
      byDistrict.set(block.districtId, cells);
    }
    for (const [id, cells] of byDistrict) {
      const keyOf = (row: number, col: number) => `${row},${col}`;
      const indexOf = new Map(
        cells.map((block) => [keyOf(block.row, block.column), block])
      );
      const seen = new Set<string>([keyOf(cells[0].row, cells[0].column)]);
      const queue = [cells[0]];
      while (queue.length > 0) {
        const block = queue.pop()!;
        for (const [dr, dc] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ] as const) {
          const neighbour = indexOf.get(
            keyOf(block.row + dr, block.column + dc)
          );
          if (neighbour === undefined) continue;
          const key = keyOf(neighbour.row, neighbour.column);
          if (!seen.has(key)) {
            seen.add(key);
            queue.push(neighbour);
          }
        }
      }
      expect(seen.size, `district ${id} is contiguous`).toBe(cells.length);
    }
  });

  it("tags every building with its district's kind", () => {
    const city = generateCity(42, definition);
    const kindById = new Map(city.districts.map((d) => [d.id, d.kind]));

    expect(city.buildings.length).toBeGreaterThan(0);
    for (const building of city.buildings) {
      expect(kindById.get(building.districtId)).toBeDefined();
    }
  });
});
