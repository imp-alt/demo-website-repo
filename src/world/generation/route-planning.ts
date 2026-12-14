import type { TerrainQueries } from "../terrain/index.js";

/**
 * Terrain-cost routing between world destinations. The road network asks for
 * a route between two meaningful endpoints; this module returns a smoothed
 * polyline that prefers valleys and flat ground, treats water as expensive
 * (so routes detour or bridge only where worthwhile), and never leaves the
 * surveyed extent. Search is a deterministic A* over a fixed lattice: the
 * neighbour order, tie-breaking, and cost model are pure functions of the
 * terrain queries, so one seed always plans the same route.
 */

/** One horizontal waypoint of a planned route. */
export interface RoutePoint {
  readonly x: number;
  readonly z: number;
}

/** The rectangle the planner is allowed to cross. */
export interface TerrainExtent {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Cost-model tunables; every default keeps routes on sane ground. */
export interface RouteOptions {
  /** Lattice resolution in world units. */
  readonly cellSize?: number;
  /** Strength of the quadratic grade penalty: cost scales with slope². */
  readonly slopeWeight?: number;
  /** Extra cost multiplier per unit length spent crossing water. */
  readonly waterWeight?: number;
  /** Perpendicular tolerance used to drop near-collinear waypoints. */
  readonly simplifyEpsilon?: number;
}

/** Lattice resolution when the caller does not choose one. */
const DEFAULT_CELL_SIZE = 8;
/** Grade penalty weight when the caller does not choose one. */
const DEFAULT_SLOPE_WEIGHT = 60;
/** Water surcharge (multiplied by step length) when unset. */
const DEFAULT_WATER_WEIGHT = 40;
/** Collinear-drop tolerance when unset. */
const DEFAULT_SIMPLIFY_EPSILON = 0.75;

/** The eight lattice neighbours, clockwise from north; the fixed order is
 * part of the determinism contract, so it must never be reshuffled. */
const NEIGHBOUR_OFFSETS: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

/** Plans one terrain-cost route; null when no lattice path exists. */
export function planTerrainRoute(
  queries: TerrainQueries,
  extent: TerrainExtent,
  from: RoutePoint,
  to: RoutePoint,
  options: RouteOptions = {}
): RoutePoint[] | null {
  const cellSize = Math.max(1, options.cellSize ?? DEFAULT_CELL_SIZE);
  const slopeWeight = options.slopeWeight ?? DEFAULT_SLOPE_WEIGHT;
  const waterWeight = options.waterWeight ?? DEFAULT_WATER_WEIGHT;
  const epsilon = options.simplifyEpsilon ?? DEFAULT_SIMPLIFY_EPSILON;
  const lattice = buildLattice(queries, extent, from, to, cellSize);
  if (lattice === null) return null;
  const cells = searchCells(lattice, slopeWeight, waterWeight);
  if (cells === null) return null;
  const waypoints = centrePath(lattice, cells);
  waypoints.unshift({ x: from.x, z: from.z });
  waypoints.push({ x: to.x, z: to.z });
  // Two Chaikin passes turn the lattice staircase into gentle curves while
  // keeping both endpoints pinned, so routes read as organic corridors.
  let rounded = smoothPolyline(waypoints);
  rounded = smoothPolyline(rounded);
  return simplifyPolyline(rounded, epsilon);
}

/** One A* lattice: fixed bounds plus per-cell terrain facts. */
interface Lattice {
  readonly columns: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly originX: number;
  readonly originZ: number;
  readonly heights: Float64Array;
  /** 1 when the cell centre sits on water. */
  readonly water: Uint8Array;
  readonly start: number;
  readonly goal: number;
}

/** Builds the search lattice over the route bounding box, expanded so the
 * path may bow around obstacles; cells outside the surveyed extent carry no
 * height sample and are impassable. */
function buildLattice(
  queries: TerrainQueries,
  extent: TerrainExtent,
  from: RoutePoint,
  to: RoutePoint,
  cellSize: number
): Lattice | null {
  const pad = cellSize * 6;
  const minX = Math.max(extent.minX, Math.min(from.x, to.x) - pad);
  const maxX = Math.min(extent.maxX, Math.max(from.x, to.x) + pad);
  const minZ = Math.max(extent.minZ, Math.min(from.z, to.z) - pad);
  const maxZ = Math.min(extent.maxZ, Math.max(from.z, to.z) + pad);
  if (maxX < minX || maxZ < minZ) return null;
  const columns = Math.max(2, Math.ceil((maxX - minX) / cellSize));
  const rows = Math.max(2, Math.ceil((maxZ - minZ) / cellSize));
  if (columns * rows > 250_000) return null;
  const heights = new Float64Array(columns * rows).fill(Number.NaN);
  const water = new Uint8Array(columns * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const x = minX + (c + 0.5) * cellSize;
      const z = minZ + (r + 0.5) * cellSize;
      const index = r * columns + c;
      const biome = queries.biomeAt(x, z);
      if (biome === undefined) continue;
      heights[index] = queries.heightAt(x, z);
      water[index] = biome === "water" ? 1 : 0;
    }
  }
  const start = nearestOpenCell(
    heights,
    water,
    columns,
    rows,
    from,
    cellSize,
    minX,
    minZ
  );
  const goal = nearestOpenCell(
    heights,
    water,
    columns,
    rows,
    to,
    cellSize,
    minX,
    minZ
  );
  if (start < 0 || goal < 0) return null;
  return {
    columns,
    rows,
    cellSize,
    originX: minX,
    originZ: minZ,
    heights,
    water,
    start,
    goal,
  };
}

/** Closest in-lattice cell to a world point that carries a terrain sample,
 * spiralling outward in ring order; -1 when the lattice holds none. */
function nearestOpenCell(
  heights: Float64Array,
  water: Uint8Array,
  columns: number,
  rows: number,
  point: RoutePoint,
  cellSize: number,
  originX: number,
  originZ: number
): number {
  const baseC = clampInt(
    Math.floor((point.x - originX) / cellSize),
    0,
    columns - 1
  );
  const baseR = clampInt(
    Math.floor((point.z - originZ) / cellSize),
    0,
    rows - 1
  );
  const open = (index: number): boolean =>
    !Number.isNaN(heights[index]) && water[index] === 0;
  if (open(baseR * columns + baseC)) return baseR * columns + baseC;
  const limit = Math.max(columns, rows);
  for (let radius = 1; radius <= limit; radius++) {
    for (let dr = -radius; dr <= radius; dr++) {
      for (let dc = -radius; dc <= radius; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== radius) continue;
        const r = baseR + dr;
        const c = baseC + dc;
        if (r < 0 || r >= rows || c < 0 || c >= columns) continue;
        const index = r * columns + c;
        if (open(index)) return index;
      }
    }
  }
  return -1;
}

/** Cost of stepping from one lattice cell to another: step length scaled by
 * a quadratic grade penalty and a water surcharge. Steep ground is punished
 * hard so routes fall into valleys; water is expensive but not forbidden,
 * which lets a route bridge a narrow river only when detouring it would be
 * plainly worse. */
function stepCost(
  lattice: Lattice,
  fromIndex: number,
  toIndex: number,
  slopeWeight: number,
  waterWeight: number
): number {
  const dc = (toIndex % lattice.columns) - (fromIndex % lattice.columns);
  const dr =
    Math.floor(toIndex / lattice.columns) -
    Math.floor(fromIndex / lattice.columns);
  const length = lattice.cellSize * Math.hypot(dc, dr);
  if (length < 1e-9) return Number.POSITIVE_INFINITY;
  const rise = lattice.heights[toIndex] - lattice.heights[fromIndex];
  const grade = Math.abs(rise) / length;
  let cost = length * (1 + slopeWeight * grade * grade);
  if (lattice.water[toIndex] === 1) cost *= 1 + waterWeight;
  return cost;
}

/** Deterministic A* over the lattice; returns the cell index path start to
 * goal inclusive, or null when the goal is unreachable. Ties break on the
 * lower cell index, so the search never depends on insertion order. */
function searchCells(
  lattice: Lattice,
  slopeWeight: number,
  waterWeight: number
): number[] | null {
  const { columns, rows, start, goal } = lattice;
  const total = columns * rows;
  const gScore = new Float64Array(total).fill(Number.POSITIVE_INFINITY);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  // Binary min-heap keyed by f-score; equal scores break on the lower cell
  // index so expansion order is a pure function of the lattice.
  const heapKeys: number[] = [];
  const heapCells: number[] = [];
  const less = (a: number, b: number): boolean =>
    heapKeys[a] < heapKeys[b] ||
    (heapKeys[a] === heapKeys[b] && heapCells[a] < heapCells[b]);
  const push = (key: number, cell: number): void => {
    heapKeys.push(key);
    heapCells.push(cell);
    let i = heapCells.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!less(i, parent)) break;
      swapAt(heapKeys, heapCells, parent, i);
      i = parent;
    }
  };
  const pop = (): number => {
    const top = heapCells[0];
    const lastKey = heapKeys.pop()!;
    const lastCell = heapCells.pop()!;
    if (heapCells.length > 0) {
      heapKeys[0] = lastKey;
      heapCells[0] = lastCell;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < heapCells.length && less(left, smallest)) smallest = left;
        if (right < heapCells.length && less(right, smallest)) smallest = right;
        if (smallest === i) break;
        swapAt(heapKeys, heapCells, i, smallest);
        i = smallest;
      }
    }
    return top;
  };
  const heuristic = (index: number): number => {
    const c = index % columns;
    const r = Math.floor(index / columns);
    const gc = goal % columns;
    const gr = Math.floor(goal / columns);
    return lattice.cellSize * Math.hypot(c - gc, r - gr);
  };
  gScore[start] = 0;
  push(heuristic(start), start);
  while (heapCells.length > 0) {
    const current = pop();
    if (current === goal) return reconstructPath(cameFrom, start, goal);
    if (closed[current] === 1) continue;
    closed[current] = 1;
    const c = current % columns;
    const r = Math.floor(current / columns);
    for (const [dc, dr] of NEIGHBOUR_OFFSETS) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nc >= columns || nr < 0 || nr >= rows) continue;
      const next = nr * columns + nc;
      if (closed[next] === 1 || Number.isNaN(lattice.heights[next])) continue;
      // Diagonal moves are rejected when either orthogonal neighbour is
      // blocked, so paths never squeeze between impassable cells.
      if (dc !== 0 && dr !== 0) {
        if (Number.isNaN(lattice.heights[r * columns + nc])) continue;
        if (Number.isNaN(lattice.heights[nr * columns + c])) continue;
      }
      const cost = stepCost(lattice, current, next, slopeWeight, waterWeight);
      const candidate = gScore[current] + cost;
      if (candidate < gScore[next]) {
        gScore[next] = candidate;
        cameFrom[next] = current;
        push(candidate + heuristic(next), next);
      }
    }
  }
  return null;
}

/** Swaps two entries across the paired heap arrays. */
function swapAt(keys: number[], cells: number[], a: number, b: number): void {
  const key = keys[a];
  keys[a] = keys[b];
  keys[b] = key;
  const cell = cells[a];
  cells[a] = cells[b];
  cells[b] = cell;
}

/** Walks cameFrom back from the goal to the start, reversed. */
function reconstructPath(
  cameFrom: Int32Array,
  start: number,
  goal: number
): number[] {
  const path: number[] = [goal];
  let cursor = goal;
  while (cursor !== start) {
    cursor = cameFrom[cursor];
    if (cursor < 0) return [];
    path.unshift(cursor);
  }
  return path;
}

/** Converts a cell-index path into world-space centres. */
function centrePath(lattice: Lattice, cells: readonly number[]): RoutePoint[] {
  return cells.map((index) => ({
    x: lattice.originX + ((index % lattice.columns) + 0.5) * lattice.cellSize,
    z:
      lattice.originZ +
      (Math.floor(index / lattice.columns) + 0.5) * lattice.cellSize,
  }));
}

/** Drops waypoints that sit within `epsilon` of the line joining their
 * neighbours' neighbours, keeping the polyline light without changing its
 * shape beyond tolerance. Endpoints are always kept. */
export function simplifyPolyline(
  points: readonly RoutePoint[],
  epsilon: number
): RoutePoint[] {
  if (points.length <= 2) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  // Iterative Ramer-Douglas-Peucker over segments of the surviving chain.
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let worst = -1;
    let worstDistance = epsilon;
    for (let i = first + 1; i < last; i++) {
      const distance = pointSegmentDistance(
        points[i],
        points[first],
        points[last]
      );
      if (distance > worstDistance) {
        worstDistance = distance;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }
  return points.filter((_, index) => keep[index] === 1);
}

/** Perpendicular distance from p to segment ab, or to p itself when degenerate. */
function pointSegmentDistance(
  p: RoutePoint,
  a: RoutePoint,
  b: RoutePoint
): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq < 1e-18) return Math.hypot(p.x - a.x, p.z - a.z);
  const t = clamp01(((p.x - a.x) * dx + (p.z - a.z) * dz) / lengthSq);
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

/** One corner-rounding Chaikin pass over an open polyline; the endpoints
 * stay pinned so a route keeps landing exactly on its destinations. */
export function smoothPolyline(points: readonly RoutePoint[]): RoutePoint[] {
  if (points.length < 3) return [...points];
  const out: RoutePoint[] = [points[0]];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    out.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 });
    out.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Walks a polyline at a fixed arc-length spacing, always including both
 * endpoints. The result is the multi-point chain elevations are sampled
 * along: spacing controls how faithfully a road follows the terrain. */
export function resamplePolyline(
  points: readonly RoutePoint[],
  spacing: number
): RoutePoint[] {
  if (points.length === 0) return [];
  if (points.length === 1 || spacing <= 0) return [...points];
  const lengths: number[] = [];
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const length = Math.hypot(
      points[i + 1].x - points[i].x,
      points[i + 1].z - points[i].z
    );
    lengths.push(length);
    total += length;
  }
  if (total < 1e-9) return [points[0]];
  const out: RoutePoint[] = [points[0]];
  let segIndex = 0;
  let segStart = 0;
  for (let d = spacing; d < total - 1e-9; d += spacing) {
    while (segIndex < lengths.length && segStart + lengths[segIndex] < d) {
      segStart += lengths[segIndex];
      segIndex++;
    }
    if (segIndex >= lengths.length) break;
    const t = (d - segStart) / lengths[segIndex];
    const a = points[segIndex];
    const b = points[segIndex + 1];
    out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  }
  const last = points[points.length - 1];
  const tail = out[out.length - 1];
  if (Math.hypot(last.x - tail.x, last.z - tail.z) > 1e-9) out.push(last);
  return out;
}

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
