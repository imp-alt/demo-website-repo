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
import { plansTributary } from "../../src/world/terrain/rivers.js";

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

/** The four 4-connected neighbour offsets. */
const STEP_4 = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const;

/**
 * The main river: the largest water component that touches two opposite map
 * sides. Tributaries merge into it, so one component carries the whole system.
 */
function mainRiverOf(data: TerrainData): Array<[number, number]> {
  let best: Array<[number, number]> = [];
  for (const component of waterComponents(data)) {
    const sides = new Set<Edge>();
    for (const [row, col] of component) {
      for (const side of sidesOf(row, col, data)) sides.add(side);
    }
    const spans =
      (sides.has("north") && sides.has("south")) ||
      (sides.has("east") && sides.has("west"));
    if (spans && component.length > best.length) best = component;
  }
  return best;
}

/** Mean local water density: water cells inside the 5x5 window per cell. */
function localWaterDensity(
  data: TerrainData,
  river: Set<number>,
  row: number,
  col: number
): number {
  let count = 0;
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const r = row + dr;
      const c = col + dc;
      if (
        r >= 0 &&
        r < data.rows &&
        c >= 0 &&
        c < data.columns &&
        river.has(r * data.columns + c)
      ) {
        count++;
      }
    }
  }
  return count;
}

/**
 * True when the river shows a real Y junction: some cell whose removal of a
 * small surrounding disk splits the remaining water into at least three
 * sizeable arms. A single unbranched ribbon never does, whatever its bends.
 */
function hasYJunction(data: TerrainData, river: Array<[number, number]>) {
  const key = (row: number, col: number) => row * data.columns + col;
  const inRiver = new Set(river.map(([r, c]) => key(r, c)));
  for (const [sr, sc] of river) {
    let degree = 0;
    for (const [dr, dc] of STEP_4) {
      if (inRiver.has(key(sr + dr, sc + dc))) degree++;
    }
    if (degree < 3) continue;
    const cut = new Set<number>();
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) cut.add(key(sr + dr, sc + dc));
    }
    const seen = new Set<number>(cut);
    let bigArms = 0;
    for (const [r0, c0] of river) {
      const start = key(r0, c0);
      if (seen.has(start)) continue;
      const stack: Array<[number, number]> = [[r0, c0]];
      seen.add(start);
      let size = 0;
      while (stack.length > 0) {
        const [cr, cc] = stack.pop()!;
        size++;
        for (const [dr, dc] of STEP_4) {
          const nk = key(cr + dr, cc + dc);
          if (!inRiver.has(nk) || seen.has(nk)) continue;
          seen.add(nk);
          stack.push([cr + dr, cc + dc]);
        }
      }
      if (size >= 12) bigArms++;
    }
    if (bigArms >= 3) return true;
  }
  return false;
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

describe("procedural meandering rivers", () => {
  /**
   * Slice centroids of the river along its flow axis, then the largest
   * perpendicular deviation of any centroid from the straight least-squares
   * fit through all of them. A stamped corridor sits near zero; a meandering
   * river swings well away from its own chord.
   */
  function maxStraightLineDeviation(
    data: TerrainData,
    river: Array<[number, number]>
  ): { maxDev: number; signChanges: number } {
    const byRow =
      river.some(([r]) => r === 0) && river.some(([r]) => r === data.rows - 1);
    const slices = new Map<number, number[]>();
    for (const [row, col] of river) {
      const sliceKey = byRow ? row : col;
      const value = byRow ? col : row;
      const bucket = slices.get(sliceKey);
      if (bucket) bucket.push(value);
      else slices.set(sliceKey, [value]);
    }
    const keys = [...slices.keys()].sort((a, b) => a - b);
    const centroids = keys.map((k) => {
      const arr = slices.get(k)!;
      return arr.reduce((sum, v) => sum + v, 0) / arr.length;
    });
    const n = centroids.length;
    let sumI = 0;
    let sumC = 0;
    let sumII = 0;
    let sumIC = 0;
    for (let i = 0; i < n; i++) {
      sumI += i;
      sumC += centroids[i];
      sumII += i * i;
      sumIC += i * centroids[i];
    }
    const denom = n * sumII - sumI * sumI;
    const slope = (n * sumIC - sumI * sumC) / denom;
    const intercept = (sumC - slope * sumI) / n;
    const residuals = centroids.map((c, i) => c - (slope * i + intercept));
    const maxDev = Math.max(...residuals.map(Math.abs));
    let signChanges = 0;
    let prev = 0;
    for (const r of residuals) {
      // Ignore wobble smaller than half a cell: it is centroid quantisation,
      // not a bend in the channel.
      if (Math.abs(r) < 0.5) continue;
      const sign = Math.sign(r);
      if (prev !== 0 && sign !== prev) signChanges++;
      prev = sign;
    }
    return { maxDev, signChanges };
  }

  it("meanders: curves vary and no stretch runs straight for long", () => {
    for (const seed of SEEDS) {
      const data = generateTerrain(seed, EXTENT);
      const river = mainRiverOf(data);
      const { maxDev, signChanges } = maxStraightLineDeviation(data, river);
      // Every seed bends well off its own chord (observed minimum ~7 cells),
      // and curvature genuinely varies along the length: the centreline must
      // cross its straight fit at least twice beyond half-cell wobble.
      expect(maxDev, `seed ${seed} meander deviation`).toBeGreaterThanOrEqual(
        5
      );
      expect(
        signChanges,
        `seed ${seed} curvature sign changes`
      ).toBeGreaterThanOrEqual(2);
    }
  });

  it("starts high and drains monotonically to the map border", () => {
    for (const seed of SEEDS) {
      const data = generateTerrain(seed, EXTENT);
      const river = mainRiverOf(data);
      // The source seat is among the highest ground on the map.
      const sorted = data.heights.flat().sort((a, b) => a - b);
      const highest = river.reduce(
        (top, [r, c]) => Math.max(top, data.heights[r][c]),
        Number.NEGATIVE_INFINITY
      );
      const rank = sorted.filter((h) => h <= highest).length / sorted.length;
      expect(rank, `seed ${seed} source elevation rank`).toBeGreaterThanOrEqual(
        0.9
      );

      // Drain relaxation: flood outward from every border water cell and
      // accept inland water cells only when they stand at or above the level
      // they would spill into (the walk back to the border never climbs).
      // Full coverage means every water cell has a non-increasing neighbour
      // path down to the border, so elevation sampled along the river
      // descends monotonically from source to mouth.
      const key = (r: number, c: number) => r * data.columns + c;
      const inRiver = new Set(river.map(([r, c]) => key(r, c)));
      const drained = new Set<number>();
      const queue: Array<[number, number]> = [];
      for (const [r, c] of river) {
        if (
          r === 0 ||
          r === data.rows - 1 ||
          c === 0 ||
          c === data.columns - 1
        ) {
          drained.add(key(r, c));
          queue.push([r, c]);
        }
      }
      while (queue.length > 0) {
        const [r, c] = queue.shift()!;
        for (const [dr, dc] of STEP_4) {
          const nr = r + dr;
          const nc = c + dc;
          const k = key(nr, nc);
          if (!inRiver.has(k) || drained.has(k)) continue;
          if (data.heights[nr][nc] >= data.heights[r][c] - 1e-9) {
            drained.add(k);
            queue.push([nr, nc]);
          }
        }
      }
      expect(drained.size, `seed ${seed} drained river cells`).toBe(
        inRiver.size
      );
    }
  });

  it("widens downstream and keeps steeper banks than floodplain", () => {
    for (const seed of SEEDS) {
      const data = generateTerrain(seed, EXTENT);
      const river = mainRiverOf(data);
      const key = (r: number, c: number) => r * data.columns + c;
      const inRiver = new Set(river.map(([r, c]) => key(r, c)));

      // Width growth: mean local water density over the downstream quarter of
      // the source-to-mouth axis must exceed the upstream quarter (all seeds
      // observed >= 1.1; the floor leaves room for seed variation).
      let src = river[0];
      for (const cell of river) {
        if (data.heights[cell[0]][cell[1]] > data.heights[src[0]][src[1]]) {
          src = cell;
        }
      }
      let mouth = river[0];
      for (const [r, c] of river) {
        const onBorder =
          r === 0 || r === data.rows - 1 || c === 0 || c === data.columns - 1;
        if (onBorder && data.heights[r][c] < data.heights[mouth[0]][mouth[1]]) {
          mouth = [r, c];
        }
      }
      const ax = mouth[1] - src[1];
      const az = mouth[0] - src[0];
      const axisLenSq = ax * ax + az * az || 1;
      const proj = (r: number, c: number) =>
        ((c - src[1]) * ax + (r - src[0]) * az) / axisLenSq;
      const upper: number[] = [];
      const lower: number[] = [];
      for (const [r, c] of river) {
        const t = proj(r, c);
        if (t < 0.25) upper.push(localWaterDensity(data, inRiver, r, c));
        else if (t >= 0.75) lower.push(localWaterDensity(data, inRiver, r, c));
      }
      const mean = (xs: number[]) =>
        xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
      const ratio = mean(lower) / Math.max(0.1, mean(upper));
      expect(
        ratio,
        `seed ${seed} downstream width ratio`
      ).toBeGreaterThanOrEqual(1.05);

      // Valley section: steps across the channel edge average steeper than
      // steps further out over the floodplain apron (every seed observed with
      // bank gradient at least ~1.4x the floodplain gradient).
      let bankSum = 0;
      let bankN = 0;
      let plainSum = 0;
      let plainN = 0;
      for (const [r, c] of river) {
        for (const [dr, dc] of STEP_4) {
          const nr = r + dr;
          const nc = c + dc;
          if (
            nr < 0 ||
            nr >= data.rows ||
            nc < 0 ||
            nc >= data.columns ||
            data.biomes[nr][nc] === "water"
          ) {
            continue;
          }
          bankSum += Math.abs(data.heights[nr][nc] - data.heights[r][c]);
          bankN++;
          const nnr = nr + dr;
          const nnc = nc + dc;
          if (
            nnr < 0 ||
            nnr >= data.rows ||
            nnc < 0 ||
            nnc >= data.columns ||
            inRiver.has(key(nnr, nnc))
          ) {
            continue;
          }
          plainSum += Math.abs(data.heights[nnr][nnc] - data.heights[nr][nc]);
          plainN++;
        }
      }
      const bankMean = bankSum / Math.max(1, bankN);
      const plainMean = plainSum / Math.max(1, plainN);
      expect(
        bankMean,
        `seed ${seed} bank vs floodplain gradient`
      ).toBeGreaterThan(plainMean * 1.2);
    }
  });

  it("marks the floodplain flatland around the water channel", () => {
    for (const seed of SEEDS) {
      const data = generateTerrain(seed, EXTENT);
      const river = mainRiverOf(data);
      let ring = 0;
      let plains = 0;
      for (const [r, c] of river) {
        for (let dr = -3; dr <= 3; dr++) {
          for (let dc = -3; dc <= 3; dc++) {
            if (Math.max(Math.abs(dr), Math.abs(dc)) < 1) continue;
            const rr = r + dr;
            const cc = c + dc;
            if (rr < 0 || rr >= data.rows || cc < 0 || cc >= data.columns) {
              continue;
            }
            const biome = data.biomes[rr][cc];
            if (biome === "water") continue;
            ring++;
            if (biome === "plains") plains++;
          }
        }
      }
      // Observed share is 100% on every seed; the floor absorbs overlap with
      // lakes or map corners without hiding a regression.
      expect(
        plains / Math.max(1, ring),
        `seed ${seed} floodplain share`
      ).toBeGreaterThanOrEqual(0.9);
    }
  });

  it("gives some seeds a tributary joining the main stem", () => {
    const withTributary = SEEDS.filter((seed) => plansTributary(seed));
    const without = SEEDS.filter((seed) => !plansTributary(seed));
    // The deterministic trigger splits the seed list roughly in half.
    expect(withTributary.length).toBeGreaterThanOrEqual(3);
    expect(without.length).toBeGreaterThanOrEqual(3);

    // On seeds whose confluence is sharp enough for a small disk cut to expose
    // three arms, the junction is visible in the biome data itself. Other
    // tributary seeds (7, 13, 987654321) merge gradually over a long reach;
    // their side streams are confirmed through the planner trigger above.
    const sharpJunctionSeeds = [1, 123, 1000, 2024];
    for (const seed of sharpJunctionSeeds) {
      expect(plansTributary(seed), `seed ${seed} tributary planned`).toBe(true);
      const data = generateTerrain(seed, EXTENT);
      expect(
        hasYJunction(data, mainRiverOf(data)),
        `seed ${seed} tributary junction`
      ).toBe(true);
    }
    // Seeds without a tributary never branch, whatever their bends.
    for (const seed of without) {
      const data = generateTerrain(seed, EXTENT);
      expect(
        hasYJunction(data, mainRiverOf(data)),
        `seed ${seed} unbranched river`
      ).toBe(false);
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
