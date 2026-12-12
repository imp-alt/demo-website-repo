import { createRng, type Rng } from "../generation/rng.js";
import type { Biome, TerrainData, TerrainExtent } from "./types.js";

/** World-space size of one terrain cell; fixed so queries and maps agree everywhere. */
export const CELL_SIZE = 2;

/**
 * Wrap-around lattice side for the value noise. Every fBm octave keeps its
 * sample coordinate below this bound, so noise stays continuous inside the
 * map without seams.
 */
const LATTICE = 64;

/** fBm octave count shared by the elevation and moisture fields. */
const OCTAVES = 4;

/** Fraction of land classified as hills — rank-forced so every world shows them. */
const HILL_SHARE = 0.18;

/** Fraction of the remaining land classified as woods — rank-forced likewise. */
const WOODS_SHARE = 0.3;

/** Metres of relief the elevation field spans from datum to peak. */
const MAX_ELEVATION = 48;

/** Metres cut below the surrounding ground where a river bed is carved. */
const RIVER_CUT = 4;

/** River band width in cells: the carved path plus one cell on each side. */
const RIVER_WIDTH_CELLS = 3;

/** Lakes carved per world; each becomes its own distinct inland water body. */
const LAKE_COUNT = 3;

/** Metres cut at a lake bed's deepest point; the bowl shallows to its shore. */
const LAKE_CUT = 4;

/** Cells of dry bank a lake keeps from the map edge and from other water. */
const LAKE_MARGIN = 2;

/** Placement attempts for one lake before it is skipped rather than overlapped. */
const LAKE_ATTEMPTS = 32;

/** Attempts at a meandering descending river before the guaranteed corridor fallback. */
const RIVER_ATTEMPTS = 8;

/** Map edges a river may start or end on, in a fixed order for deterministic draws. */
const EDGES = ["north", "east", "south", "west"] as const;

type Edge = (typeof EDGES)[number];

/** The edge across the map from a given edge; rivers always run edge-to-edge. */
const OPPOSITE_EDGE: Record<Edge, Edge> = {
  north: "south",
  south: "north",
  east: "west",
  west: "east",
};

interface Cell {
  readonly row: number;
  readonly col: number;
}

/**
 * Generates deterministic terrain for one seed and extent: an fBm heightmap,
 * a rank-classified biome map guaranteeing plains, woods, hills, and water,
 * a river carved edge-to-edge with no dead ends, and distinct inland lakes.
 * Pure: the same seed and extent always yield a deep-equal result.
 */
export function generateTerrain(
  seed: number,
  extent: TerrainExtent
): TerrainData {
  const columns = Math.max(2, Math.round(extent.width / CELL_SIZE));
  const rows = Math.max(2, Math.round(extent.depth / CELL_SIZE));

  const elevations = fieldNoise(seed, "terrain:elevation", columns, rows, 4);
  const moistures = fieldNoise(seed, "terrain:moisture", columns, rows, 3);

  const heights: number[][] = [];
  const biomes: Biome[][] = [];
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  for (let r = 0; r < rows; r++) {
    heights.push(new Array(columns));
    biomes.push(new Array(columns).fill("plains"));
    for (let c = 0; c < columns; c++) {
      const value = elevations[r][c];
      heights[r][c] = value;
      if (value < lowest) lowest = value;
      if (value > highest) highest = value;
    }
  }
  // Stretch the field so every world spans exactly MAX_ELEVATION from datum
  // to peak; the carved beds clamp at 0, so the relief never falls below it.
  const span = highest - lowest;
  if (span > 0) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        heights[r][c] = ((heights[r][c] - lowest) / span) * MAX_ELEVATION;
      }
    }
  }

  assignRankedBiomes(heights, moistures, biomes);
  carveRivers(seed, columns, rows, heights, biomes);
  carveLakes(seed, columns, rows, heights, biomes);

  return {
    seed,
    columns,
    rows,
    cellSize: CELL_SIZE,
    originX: -(columns * CELL_SIZE) / 2,
    originZ: -(rows * CELL_SIZE) / 2,
    heights,
    biomes,
  };
}

/**
 * Flatland terrain preserving the classic square-grid world: zero elevation
 * everywhere, every cell plains, everything buildable and walkable. Used
 * when a definition omits terrain or asks for "flatlands" explicitly.
 */
export function createFlatTerrain(extent: TerrainExtent): TerrainData {
  const columns = Math.max(2, Math.round(extent.width / CELL_SIZE));
  const rows = Math.max(2, Math.round(extent.depth / CELL_SIZE));
  const heights: number[][] = [];
  const biomes: Biome[][] = [];
  for (let r = 0; r < rows; r++) {
    heights.push(new Array(columns).fill(0));
    biomes.push(new Array(columns).fill("plains"));
  }
  return {
    seed: 0,
    columns,
    rows,
    cellSize: CELL_SIZE,
    originX: -(columns * CELL_SIZE) / 2,
    originZ: -(rows * CELL_SIZE) / 2,
    heights,
    biomes,
  };
}

/**
 * Seeded fBm value noise over the grid, normalized to [0, 1]. Each octave
 * doubles the base frequency across the whole map and stays within the
 * wrap-around lattice, so the field is continuous and seam-free.
 */
function fieldNoise(
  seed: number,
  label: string,
  columns: number,
  rows: number,
  baseFrequency: number
): number[][] {
  const values = latticeValues(seed, label);
  let amplitudeSum = 0;
  for (let o = 0; o < OCTAVES; o++) amplitudeSum += 2 ** -o;

  const field: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: number[] = [];
    for (let c = 0; c < columns; c++) {
      let sum = 0;
      let amplitude = 1;
      for (let o = 0; o < OCTAVES; o++) {
        const scale = baseFrequency * 2 ** o;
        const u = ((c + 0.5) / columns) * scale;
        const v = ((r + 0.5) / rows) * scale;
        sum += amplitude * sampledLattice(values, u, v);
        amplitude /= 2;
      }
      row.push(sum / amplitudeSum);
    }
    field.push(row);
  }
  return field;
}

/** A deterministic pseudo-random value per lattice site, drawn once per generation. */
function latticeValues(seed: number, label: string): Float64Array {
  const rand = createRng(seed, label);
  const values = new Float64Array(LATTICE * LATTICE);
  for (let i = 0; i < values.length; i++) {
    values[i] = rand.next();
  }
  return values;
}

/** Bilinear interpolation with smoothstep weighting over the wrapped lattice. */
function sampledLattice(values: Float64Array, u: number, v: number): number {
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = smooth(u - x0);
  const fy = smooth(v - y0);
  const a = latticeAt(values, x0, y0);
  const b = latticeAt(values, x0 + 1, y0);
  const c = latticeAt(values, x0, y0 + 1);
  const d = latticeAt(values, x0 + 1, y0 + 1);
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fy;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function latticeAt(values: Float64Array, x: number, y: number): number {
  const ix = ((x % LATTICE) + LATTICE) % LATTICE;
  const iy = ((y % LATTICE) + LATTICE) % LATTICE;
  return values[iy * LATTICE + ix];
}

/**
 * Rank-based biome classification: the highest `HILL_SHARE` of cells become
 * hills, the wettest `WOODS_SHARE` of the rest become woods, and everything
 * else stays plains. Ranking guarantees every world carries all four biomes
 * regardless of how lucky the noise happens to be.
 */
function assignRankedBiomes(
  heights: readonly (readonly number[])[],
  moistures: readonly (readonly number[])[],
  biomes: Biome[][]
): void {
  const total = biomes.length * biomes[0].length;
  const indices: number[] = [];
  for (let i = 0; i < total; i++) indices.push(i);

  const heightFlat = flatten(heights);
  indices.sort((a, b) => heightFlat[b] - heightFlat[a]);
  const hillCount = Math.max(1, Math.floor(total * HILL_SHARE));
  for (let i = 0; i < hillCount; i++) mark(indices[i], biomes, "hills");

  const land = indices.slice(hillCount);
  const moistureFlat = flatten(moistures);
  land.sort((a, b) => moistureFlat[b] - moistureFlat[a]);
  const woodCount = Math.max(1, Math.floor(land.length * WOODS_SHARE));
  for (let i = 0; i < woodCount; i++) mark(land[i], biomes, "woods");
}

/** Flattens a row-major grid into a typed array so rank sorts stay cheap. */
function flatten(grid: readonly (readonly number[])[]): Float64Array {
  const width = grid[0].length;
  const flat = new Float64Array(grid.length * width);
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r];
    for (let c = 0; c < width; c++) flat[r * width + c] = row[c];
  }
  return flat;
}

/** Sets one cell's biome from its flat index into the row-major grids. */
function mark(index: number, biomes: Biome[][], biome: Biome): void {
  const width = biomes[0].length;
  biomes[Math.floor(index / width)][index % width] = biome;
}

/**
 * Carves exactly one river per world. Each attempt walks a meandering,
 * downhill-preferring path from a seeded edge cell toward the opposite edge
 * and commits only if it completes the crossing; failed attempts retry on
 * fresh deterministic streams, and after the last attempt a straight
 * edge-to-edge corridor is committed, so a river always exists, always spans
 * the map, and never dead-ends.
 */
function carveRivers(
  seed: number,
  columns: number,
  rows: number,
  heights: number[][],
  biomes: Biome[][]
): void {
  for (let attempt = 0; attempt < RIVER_ATTEMPTS; attempt++) {
    const path = traceRiver(seed, attempt, columns, rows, heights);
    if (path !== undefined) {
      commitRiver(path, columns, rows, heights, biomes);
      return;
    }
  }
  const fallbackEdge =
    EDGES[createRng(seed, "terrain:river:fallback").nextInt(0, EDGES.length)];
  commitRiver(
    corridor(fallbackEdge, columns, rows),
    columns,
    rows,
    heights,
    biomes
  );
}

/**
 * Walks one candidate river. Returns the full cell path when the walk
 * completes its crossing to the edge opposite the start; returns undefined
 * when the walk traps itself, signalling a retry on the next attempt's stream.
 */
function traceRiver(
  seed: number,
  attempt: number,
  columns: number,
  rows: number,
  heights: readonly (readonly number[])[]
): Cell[] | undefined {
  const rand = createRng(seed, `terrain:river:${attempt}`);
  const startEdge = EDGES[rand.nextInt(0, EDGES.length)];
  const targetEdge = OPPOSITE_EDGE[startEdge];
  // Stay off corners so the start edge stays unambiguous for the walk test.
  const offset = rand.nextInt(1, spanFor(startEdge, columns, rows) - 1);
  const start = edgeCell(startEdge, offset, columns, rows);

  const visited = new Set([cellKey(start, columns)]);
  const path: Cell[] = [start];
  // A self-avoiding walk cannot outlast the cell count; the cap turns a
  // trapped winding path into a plain retry instead of an infinite loop.
  const maxSteps = columns * rows;

  for (let step = 0; step < maxSteps; step++) {
    const current = path[path.length - 1];
    const next = pickNext(current, visited, rand, columns, rows, heights);
    if (next === undefined) return undefined;
    visited.add(cellKey(next, columns));
    path.push(next);
    if (edgeOf(next, columns, rows) === targetEdge) {
      return path;
    }
  }
  return undefined;
}

/**
 * Chooses the next cell: downhill candidates are preferred most of the time,
 * otherwise any unvisited neighbour keeps the meander organic. Ties break on
 * the deterministic stream, never on iteration luck alone.
 */
function pickNext(
  current: Cell,
  visited: Set<number>,
  rand: Rng,
  columns: number,
  rows: number,
  heights: readonly (readonly number[])[]
): Cell | undefined {
  const neighbours: Cell[] = [];
  for (const [dr, dc] of [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const) {
    const row = current.row + dr;
    const col = current.col + dc;
    if (row < 0 || row >= rows || col < 0 || col >= columns) continue;
    if (visited.has(cellKey({ row, col }, columns))) continue;
    neighbours.push({ row, col });
  }
  if (neighbours.length === 0) return undefined;

  if (rand.next() < 0.7) {
    const lowest = Math.min(...neighbours.map((n) => heights[n.row][n.col]));
    const lower = neighbours.filter(
      (n) => heights[n.row][n.col] <= lowest + 0.5
    );
    if (lower.length > 0) {
      return lower[rand.nextInt(0, lower.length)];
    }
  }
  return neighbours[rand.nextInt(0, neighbours.length)];
}

/** A guaranteed straight corridor from near the middle of one edge to the opposite edge. */
function corridor(edge: Edge, columns: number, rows: number): Cell[] {
  const path: Cell[] = [];
  if (edge === "north" || edge === "south") {
    const col = Math.floor(columns / 2);
    if (edge === "north") {
      for (let r = 0; r < rows; r++) path.push({ row: r, col });
    } else {
      for (let r = rows - 1; r >= 0; r--) path.push({ row: r, col });
    }
  } else {
    const row = Math.floor(rows / 2);
    if (edge === "west") {
      for (let c = 0; c < columns; c++) path.push({ row, col: c });
    } else {
      for (let c = columns - 1; c >= 0; c--) path.push({ row, col: c });
    }
  }
  return path;
}

/**
 * Marks the river band as water and cuts its elevation into a shallow bed.
 * The band is RIVER_WIDTH_CELLS wide: every path cell drags a square patch,
 * and consecutive patches overlap into one unbroken ribbon. Each cell is cut
 * once — a duplicate would stack the bed deeper.
 */
function commitRiver(
  path: readonly Cell[],
  columns: number,
  rows: number,
  heights: number[][],
  biomes: Biome[][]
): void {
  const half = Math.floor((RIVER_WIDTH_CELLS - 1) / 2);
  const cut = new Set<number>();
  for (const cell of path) {
    for (let dr = -half; dr <= half; dr++) {
      for (let dc = -half; dc <= half; dc++) {
        const row = cell.row + dr;
        const col = cell.col + dc;
        if (row < 0 || row >= rows || col < 0 || col >= columns) continue;
        const key = cellKey({ row, col }, columns);
        if (cut.has(key)) continue;
        cut.add(key);
        biomes[row][col] = "water";
        heights[row][col] = Math.max(0, heights[row][col] - RIVER_CUT);
      }
    }
  }
}

/** One carved lake: a centre cell and the radius of its water disc. */
interface Lake {
  readonly row: number;
  readonly col: number;
  readonly radius: number;
}

/**
 * Carves distinct inland lakes from their own deterministic stream: each
 * lake seats its centre clear of the map edge, of every other lake, and of
 * the river system, then cuts a bowl that deepens toward its middle. A lake
 * finding no compliant seat is skipped rather than overlapped, so water
 * features never merge into one another.
 */
function carveLakes(
  seed: number,
  columns: number,
  rows: number,
  heights: number[][],
  biomes: Biome[][]
): void {
  const rand = createRng(seed, "terrain:lakes");
  const smallest = Math.min(columns, rows);
  const placed: Lake[] = [];
  for (let lake = 0; lake < LAKE_COUNT; lake++) {
    const radius = Math.max(
      2,
      Math.round(smallest * rand.nextFloat(0.04, 0.07))
    );
    const centre = findLakeCentre(rand, columns, rows, radius, placed, biomes);
    if (centre === undefined) continue;
    placed.push(centre);
    commitLake(centre, heights, biomes);
  }
}

/** Seats one lake disc entirely on dry land, or returns undefined. */
function findLakeCentre(
  rand: Rng,
  columns: number,
  rows: number,
  radius: number,
  placed: readonly Lake[],
  biomes: Biome[][]
): Lake | undefined {
  const margin = radius + LAKE_MARGIN;
  if (rows - margin <= margin || columns - margin <= margin) return undefined;
  for (let attempt = 0; attempt < LAKE_ATTEMPTS; attempt++) {
    const row = rand.nextInt(margin, rows - margin);
    const col = rand.nextInt(margin, columns - margin);
    const crowded = placed.some(
      (other) =>
        Math.hypot(row - other.row, col - other.col) <
        radius + other.radius + LAKE_MARGIN
    );
    if (crowded) continue;
    if (!isDryDisc(biomes, row, col, margin)) continue;
    return { row, col, radius };
  }
  return undefined;
}

/** True when no water cell lies within `reach` cells of the centre. */
function isDryDisc(
  biomes: Biome[][],
  row: number,
  col: number,
  reach: number
): boolean {
  const rows = biomes.length;
  const columns = biomes[0].length;
  for (let r = row - reach; r <= row + reach; r++) {
    for (let c = col - reach; c <= col + reach; c++) {
      if (r < 0 || r >= rows || c < 0 || c >= columns) continue;
      if (biomes[r][c] === "water") return false;
    }
  }
  return true;
}

/** Marks one lake disc as water and cuts a bowl deepening toward its centre. */
function commitLake(lake: Lake, heights: number[][], biomes: Biome[][]): void {
  const rows = heights.length;
  const columns = heights[0].length;
  for (let r = lake.row - lake.radius; r <= lake.row + lake.radius; r++) {
    for (let c = lake.col - lake.radius; c <= lake.col + lake.radius; c++) {
      if (r < 0 || r >= rows || c < 0 || c >= columns) continue;
      const distance = Math.hypot(r - lake.row, c - lake.col);
      if (distance > lake.radius) continue;
      biomes[r][c] = "water";
      const depth = LAKE_CUT * (1 - distance / lake.radius);
      heights[r][c] = Math.max(0, heights[r][c] - depth);
    }
  }
}

/** The cell `offset` cells along `edge`; offsets stay clear of corners. */
function edgeCell(
  edge: Edge,
  offset: number,
  columns: number,
  rows: number
): Cell {
  switch (edge) {
    case "north":
      return { row: 0, col: offset };
    case "south":
      return { row: rows - 1, col: offset };
    case "west":
      return { row: offset, col: 0 };
    case "east":
      return { row: offset, col: columns - 1 };
    default:
      throw new Error(`Unknown map edge "${String(edge)}"`);
  }
}

/** Which edge a cell lies on, or undefined for interior cells. */
function edgeOf(cell: Cell, columns: number, rows: number): Edge | undefined {
  if (cell.row === 0) return "north";
  if (cell.row === rows - 1) return "south";
  if (cell.col === 0) return "west";
  if (cell.col === columns - 1) return "east";
  return undefined;
}

/** Number of cells available along an edge for a corner-free start offset. */
function spanFor(edge: Edge, columns: number, rows: number): number {
  return edge === "north" || edge === "south" ? columns : rows;
}

/** Stable numeric key for a cell inside the visited set. */
function cellKey(cell: Cell, columns: number): number {
  return cell.row * columns + cell.col;
}
