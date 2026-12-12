import { describe, expect, it } from "vitest";
import defaultCity from "../../src/world/generation/definitions/default-city.json";
import { generateCity } from "../../src/world/generation/generate.js";
import type { WorldDefinition } from "../../src/world/generation/types.js";
import {
  createFlatTerrain,
  createTerrainQueries,
  generateTerrain,
} from "../../src/world/terrain/index.js";
import {
  TERRAIN_BIOMES,
  type Biome,
  type TerrainData,
} from "../../src/world/terrain/types.js";

const definition = defaultCity as unknown as WorldDefinition;

/** The map extent every generated world shares, matching the default city. */
const EXTENT = { width: definition.map.width, depth: definition.map.depth };

/** More than the required ten seeds, spread across magnitudes. */
const SEEDS = [1, 2, 3, 7, 13, 42, 99, 123, 1000, 2024, 31337, 987654321];

/**
 * Minimum map share each biome must hold in every generated world. Hills,
 * woods, and plains are rank-forced well above these floors; water comes
 * from the guaranteed edge-to-edge river and the inland lakes.
 */
const MIN_SHARE: Record<Biome, number> = {
  plains: 0.25,
  woods: 0.15,
  hills: 0.1,
  water: 0.005,
};

interface Coverage {
  readonly counts: Record<Biome, number>;
  readonly total: number;
}

function coverageOf(data: TerrainData): Coverage {
  const counts = { plains: 0, woods: 0, hills: 0, water: 0 } as Record<
    Biome,
    number
  >;
  let total = 0;
  for (const row of data.biomes) {
    for (const biome of row) {
      counts[biome]++;
      total++;
    }
  }
  return { counts, total };
}

const EDGES = ["north", "east", "south", "west"] as const;
type Edge = (typeof EDGES)[number];

/** Sides of the map a cell touches; corners touch two. */
function sidesOf(row: number, col: number, data: TerrainData): Set<Edge> {
  const sides = new Set<Edge>();
  if (row === 0) sides.add("north");
  if (row === data.rows - 1) sides.add("south");
  if (col === 0) sides.add("west");
  if (col === data.columns - 1) sides.add("east");
  return sides;
}

/** Flood-fills 4-connected components over the water cells of a terrain. */
function waterComponents(data: TerrainData): Array<Array<[number, number]>> {
  const seen = new Set<number>();
  const components: Array<Array<[number, number]>> = [];
  const key = (row: number, col: number) => row * data.columns + col;
  for (let r = 0; r < data.rows; r++) {
    for (let c = 0; c < data.columns; c++) {
      if (data.biomes[r][c] !== "water" || seen.has(key(r, c))) continue;
      const component: Array<[number, number]> = [];
      const queue: Array<[number, number]> = [[r, c]];
      seen.add(key(r, c));
      while (queue.length > 0) {
        const [row, col] = queue.pop()!;
        component.push([row, col]);
        for (const [dr, dc] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ] as const) {
          const nr = row + dr;
          const nc = col + dc;
          if (
            nr >= 0 &&
            nr < data.rows &&
            nc >= 0 &&
            nc < data.columns &&
            data.biomes[nr][nc] === "water" &&
            !seen.has(key(nr, nc))
          ) {
            seen.add(key(nr, nc));
            queue.push([nr, nc]);
          }
        }
      }
      components.push(component);
    }
  }
  return components;
}

/** World position of a cell centre, where height queries read the stored elevation exactly. */
function centreOf(data: TerrainData, row: number, col: number) {
  return {
    x: data.originX + (col + 0.5) * data.cellSize,
    z: data.originZ + (row + 0.5) * data.cellSize,
  };
}

describe("generateTerrain determinism", () => {
  it("produces deep-equal heightmap and biome maps for the same seed", () => {
    for (const seed of SEEDS) {
      const first = generateTerrain(seed, EXTENT);
      const second = generateTerrain(seed, EXTENT);
      expect(second, `seed ${seed}`).toEqual(first);
      expect(second.heights, `seed ${seed} heights`).toEqual(first.heights);
      expect(second.biomes, `seed ${seed} biomes`).toEqual(first.biomes);
    }
  });

  it("seeds diverge into different landscapes", () => {
    const one = generateTerrain(SEEDS[0], EXTENT);
    const other = generateTerrain(SEEDS[SEEDS.length - 1], EXTENT);
    expect(other.heights).not.toEqual(one.heights);
  });
});

describe("generateTerrain biome coverage", () => {
  it("carries all four biomes above their minimum share in every world", () => {
    for (const seed of SEEDS) {
      const data = generateTerrain(seed, EXTENT);
      const { counts, total } = coverageOf(data);
      if (process.env.TERRAIN_COVERAGE_REPORT !== undefined) {
        const shares = TERRAIN_BIOMES.map(
          (b) => `${b}=${((counts[b] / total) * 100).toFixed(2)}%`
        ).join(" ");
        console.log(`seed ${seed}: ${shares}`);
      }
      for (const biome of TERRAIN_BIOMES) {
        expect(counts[biome], `seed ${seed} biome ${biome}`).toBeGreaterThan(0);
        expect(
          counts[biome] / total,
          `seed ${seed} share of ${biome}`
        ).toBeGreaterThanOrEqual(MIN_SHARE[biome]);
      }
    }
  });
});

describe("river and lake connectivity", () => {
  it("carves one continuous edge-to-edge river beside distinct inland lakes", () => {
    for (const seed of SEEDS) {
      const data = generateTerrain(seed, EXTENT);
      const components = waterComponents(data);
      // One water body spans the map — the river — and every other body is
      // an inland lake, never merged with the river or with another lake.
      const rivers = components.filter((component) => {
        const sides = new Set<Edge>();
        for (const [row, col] of component) {
          for (const side of sidesOf(row, col, data)) sides.add(side);
        }
        return sides.size >= 2;
      });
      expect(rivers.length, `seed ${seed} edge-spanning bodies`).toBe(1);
      const river = rivers[0];
      const lakes = components.filter((component) => component !== river);
      expect(lakes.length, `seed ${seed} lakes`).toBeGreaterThanOrEqual(2);
      for (const lake of lakes) {
        for (const [row, col] of lake) {
          expect(
            sidesOf(row, col, data).size,
            `seed ${seed} lake cell ${row},${col} touches an edge`
          ).toBe(0);
        }
      }

      // The river spans the map: it covers at least the shorter map
      // dimension in cells.
      expect(river.length, `seed ${seed} river length`).toBeGreaterThanOrEqual(
        Math.min(data.columns, data.rows)
      );

      // Continuity: every interior water cell keeps a 4-connected water
      // neighbour, so the carved path is unbroken end to end.
      for (const [row, col] of river) {
        const onBoundary =
          row === 0 ||
          row === data.rows - 1 ||
          col === 0 ||
          col === data.columns - 1;
        if (onBoundary) continue;
        let neighbours = 0;
        for (const [dr, dc] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ] as const) {
          if (data.biomes[row + dr]?.[col + dc] === "water") neighbours++;
        }
        expect(
          neighbours,
          `seed ${seed} cell ${row},${col}`
        ).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

describe("dramatic geography", () => {
  it("spans at least forty metres of relief from datum to peak", () => {
    for (const seed of SEEDS) {
      const data = generateTerrain(seed, EXTENT);
      let lowest = Number.POSITIVE_INFINITY;
      let highest = Number.NEGATIVE_INFINITY;
      for (const row of data.heights) {
        for (const height of row) {
          if (height < lowest) lowest = height;
          if (height > highest) highest = height;
        }
      }
      expect(highest - lowest, `seed ${seed} relief`).toBeGreaterThanOrEqual(
        40
      );
    }
  });

  it("cuts the river into a band at least three cells wide", () => {
    for (const seed of SEEDS) {
      const data = generateTerrain(seed, EXTENT);
      // A three-cell-wide band holds cells whose entire 3x3 neighbourhood
      // is water; a one-cell ribbon holds none.
      let patches = 0;
      for (let r = 1; r < data.rows - 1; r++) {
        for (let c = 1; c < data.columns - 1; c++) {
          let enclosed = true;
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (data.biomes[r + dr][c + dc] !== "water") enclosed = false;
            }
          }
          if (enclosed) patches++;
        }
      }
      expect(
        patches,
        `seed ${seed} three-cell-wide river band`
      ).toBeGreaterThanOrEqual(30);
    }
  });
});

describe("terrain query API", () => {
  it("answers elevation, biome, buildability, and walkability by world position", () => {
    const data = generateTerrain(42, EXTENT);
    const queries = createTerrainQueries(data);

    // Cell-centre elevation reads back the stored height exactly.
    for (const [row, col] of [
      [0, 0],
      [Math.floor(data.rows / 2), Math.floor(data.columns / 2)],
      [data.rows - 1, data.columns - 1],
    ] as const) {
      const { x, z } = centreOf(data, row, col);
      expect(queries.heightAt(x, z)).toBeCloseTo(data.heights[row][col], 10);
      expect(queries.biomeAt(x, z)).toBe(data.biomes[row][col]);
    }

    // Water blocks building and walking; land allows both.
    let sawWater = false;
    let sawLand = false;
    for (let r = 0; r < data.rows; r++) {
      for (let c = 0; c < data.columns; c++) {
        const { x, z } = centreOf(data, r, c);
        const water = data.biomes[r][c] === "water";
        if (water) {
          sawWater = true;
          expect(queries.isBuildable(x, z), `water buildable ${r},${c}`).toBe(
            false
          );
          expect(queries.isWalkable(x, z), `water walkable ${r},${c}`).toBe(
            false
          );
        } else {
          sawLand = true;
          expect(queries.isBuildable(x, z)).toBe(true);
          expect(queries.isWalkable(x, z)).toBe(true);
        }
      }
    }
    expect(sawWater).toBe(true);
    expect(sawLand).toBe(true);

    // Outside the extent: datum elevation, no biome, nothing passable.
    expect(queries.heightAt(-10000, 0)).toBe(0);
    expect(queries.heightAt(0, 10000)).toBe(0);
    expect(queries.biomeAt(-10000, -10000)).toBeUndefined();
    expect(queries.isBuildable(-10000, 0)).toBe(false);
    expect(queries.isWalkable(0, 10000)).toBe(false);
  });

  it("interpolates smoothly between cell centres inside the extent", () => {
    const data = generateTerrain(7, EXTENT);
    const queries = createTerrainQueries(data);
    const a = centreOf(data, 10, 10);
    const b = centreOf(data, 10, 11);
    const mid = (a.x + b.x) / 2;
    const midHeight = queries.heightAt(mid, a.z);
    const lo = Math.min(data.heights[10][10], data.heights[10][11]);
    const hi = Math.max(data.heights[10][10], data.heights[10][11]);
    expect(midHeight).toBeGreaterThanOrEqual(lo - 1e-9);
    expect(midHeight).toBeLessThanOrEqual(hi + 1e-9);
  });
});

describe("flatlands compatibility", () => {
  it("keeps the classic flat world when terrain is absent or flatlands", () => {
    const withoutTerrain = generateCity(77, definition);
    const flatlands = generateCity(77, {
      ...definition,
      terrain: { kind: "flatlands" },
    });

    // Layouts are unchanged from the pre-terrain world...
    expect(flatlands.roadNodes).toEqual(withoutTerrain.roadNodes);
    expect(flatlands.buildings).toEqual(withoutTerrain.buildings);
    expect(flatlands.blocks).toEqual(withoutTerrain.blocks);

    // ...and the attached terrain is uniformly flat, zero-elevation plains.
    for (const terrain of [withoutTerrain.terrain, flatlands.terrain]) {
      expect(terrain.heights.flat().every((h) => h === 0)).toBe(true);
      expect(terrain.biomes.flat().every((b) => b === "plains")).toBe(true);
      const queries = createTerrainQueries(terrain);
      expect(queries.heightAt(0, 0)).toBe(0);
      expect(queries.isBuildable(0, 0)).toBe(true);
      expect(queries.isWalkable(0, 0)).toBe(true);
    }
    expect(createFlatTerrain(EXTENT)).toEqual(flatlands.terrain);
  });

  it("attaches generated terrain to the city and stays deterministic", () => {
    const generated: WorldDefinition = {
      ...definition,
      terrain: { kind: "generated" },
    };
    const first = generateCity(5, generated);
    const second = generateCity(5, generated);
    expect(second).toEqual(first);

    // Road nodes ride the terrain surface — banks, subdivisions, and
    // sidewalks included — while building placements keep their ground-level
    // y=0 until render cards lift them.
    const nodeQueries = createTerrainQueries(first.terrain);
    for (const node of first.roadNodes) {
      expect(node.position.y, `${node.id} rides the terrain`).toBe(
        nodeQueries.heightAt(node.position.x, node.position.z)
      );
    }
    expect(first.buildings.every((b) => b.position.y === 0)).toBe(true);

    const coverage = coverageOf(first.terrain);
    for (const biome of TERRAIN_BIOMES) {
      expect(coverage.counts[biome]).toBeGreaterThan(0);
    }
  });

  it("refuses an unknown terrain kind", () => {
    expect(() =>
      generateCity(1, {
        ...definition,
        terrain: { kind: "mountains" } as unknown as WorldDefinition["terrain"],
      })
    ).toThrow(/unknown terrain kind/);
  });
});
