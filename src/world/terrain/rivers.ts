import { createRng } from "../generation/rng.js";
import type { Biome } from "./types.js";

/**
 * Procedural meandering rivers carved FROM the landscape. Each world gets one
 * main stem: a source seated in elevated terrain on a map edge, routed toward
 * the opposite edge by following the natural gradient (descents are cheap,
 * climbs cost), smoothed into a sinuous centerline whose channel width grows
 * downstream with slow alternation and whose bed descends monotonically from
 * source to mouth. The carved valley is a gentle floodplain apron around a
 * steeper incised channel; some seeds also grow a smaller tributary joining
 * the main stem mid-map. Pure data in, pure mutation out: every random draw
 * comes from labelled streams over the seed.
 */

/** Minimum channel half-width near the source, in cells. */
const CHANNEL_HALF_MIN = 1.0;

/** Maximum channel half-width at the mouth, in cells. */
const CHANNEL_HALF_MAX = 2.4;

/** Floodplain apron base beyond the channel bank, in cells. */
const FLOODPLAIN_BASE = 2.4;

/** Floodplain apron growth proportional to channel half-width. */
const FLOODPLAIN_RATIO = 1.1;

/** Metres of shallow dish cut across the floodplain apron. */
const FLOODPLAIN_CUT = 2.0;

/** Metres the channel bed rises from its deepest point to the bank edge. */
const BANK_RISE = 3.2;

/** Base routing cost per step, flat terrain included. */
const STEP_COST = 0.02;

/** Routing cost added per metre climbed above the current cell. */
const CLIMB_COST = 1.6;

/** Candidate source positions scored per map edge. */
const SOURCE_SAMPLES = 20;

/** Corner clearance for edge-seated sources and mouths, in cells. */
const EDGE_MARGIN = 4;

/** Share of seeds that also grow a tributary. */
const TRIBUTARY_SHARE = 0.5;

/** Channel-width scale of a tributary relative to the main stem. */
const TRIBUTARY_WIDTH_SCALE = 0.55;

/** Depth scale (bed drop) of a tributary relative to the main stem. */
const TRIBUTARY_DEPTH_SCALE = 0.6;

interface Point {
  readonly x: number;
  readonly y: number;
}

/** A polyline sample station: position plus per-sample carve geometry. */
interface Station {
  readonly x: number;
  readonly y: number;
  /** Channel half-width at this station, in cells. */
  readonly halfWidth: number;
  /** Floodplain outer radius at this station, in cells. */
  readonly apron: number;
  /** Channel bed elevation at this station, in metres. */
  readonly bed: number;
}

type River = Station[];

/** Min-heap over `(cost, node)` pairs; ties break on the node index so the
 * search is deterministic on every platform. Field-based pop avoids
 * allocating a result object per pop: routing searches settle hundreds of
 * thousands of nodes per world. */
class MinHeap {
  private readonly costs: number[] = [];
  private readonly nodes: number[] = [];
  private topCost = 0;
  private topNode = -1;

  get size(): number {
    return this.costs.length;
  }

  push(cost: number, node: number): void {
    this.costs.push(cost);
    this.nodes.push(node);
    let i = this.costs.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(i, parent)) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): void {
    this.topCost = this.costs[0];
    this.topNode = this.nodes[0];
    const lastCost = this.costs.pop()!;
    const lastNode = this.nodes.pop()!;
    if (this.costs.length > 0) {
      this.costs[0] = lastCost;
      this.nodes[0] = lastNode;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.costs.length && this.less(left, smallest)) {
          smallest = left;
        }
        if (right < this.costs.length && this.less(right, smallest)) {
          smallest = right;
        }
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
  }

  get topCostValue(): number {
    return this.topCost;
  }

  get topNodeValue(): number {
    return this.topNode;
  }

  private less(a: number, b: number): boolean {
    if (this.costs[a] !== this.costs[b]) return this.costs[a] < this.costs[b];
    return this.nodes[a] < this.nodes[b];
  }

  private swap(a: number, b: number): void {
    const cost = this.costs[a];
    this.costs[a] = this.costs[b];
    this.costs[b] = cost;
    const node = this.nodes[a];
    this.nodes[a] = this.nodes[b];
    this.nodes[b] = node;
  }
}

/** Map edges a river may seat its source on, in a fixed order for scoring. */
const EDGES = ["north", "east", "south", "west"] as const;

type Edge = (typeof EDGES)[number];

/** A reachability goal over grid cells, used by the routing search. */
type Goal = (row: number, col: number) => boolean;

/**
 * Whether this seed's deterministic tributary draw adds a side stream.
 * Exported so tests can tell which worlds should show a confluence.
 */
export function plansTributary(seed: number): boolean {
  return createRng(seed, "terrain:rivers:tributary").next() < TRIBUTARY_SHARE;
}

/**
 * Carves the river system for one world: the main stem plus an occasional
 * tributary drawn from its own deterministic stream.
 */
export function carveRiverSystem(
  seed: number,
  columns: number,
  rows: number,
  heights: number[][],
  biomes: Biome[][]
): void {
  const main = carveMainRiver(seed, columns, rows, heights, biomes);
  if (plansTributary(seed)) {
    carveTributary(seed, columns, rows, heights, biomes, main);
  }
  enforceDrainage(columns, rows, heights, biomes);
}

/**
 * Makes the carved water surface drain: a priority flood seeds every water
 * cell on the map border and raises inland water cells to their spill level.
 * The result never lowers ground, and every water cell then has a
 * non-increasing neighbour path to the border — elevation sampled along the
 * river descends monotonically from source to mouth.
 */
function enforceDrainage(
  columns: number,
  rows: number,
  heights: number[][],
  biomes: Biome[][]
): void {
  const heap = new MinHeap();
  const settled = new Uint8Array(columns * rows);
  for (let r = 0; r < rows; r++) {
    for (const c of [0, columns - 1]) {
      if (biomes[r][c] !== "water") continue;
      const idx = r * columns + c;
      if (settled[idx]) continue;
      settled[idx] = 1;
      heap.push(heights[r][c], idx);
    }
  }
  for (let c = 0; c < columns; c++) {
    for (const r of [0, rows - 1]) {
      if (biomes[r][c] !== "water") continue;
      const idx = r * columns + c;
      if (settled[idx]) continue;
      settled[idx] = 1;
      heap.push(heights[r][c], idx);
    }
  }
  while (heap.size > 0) {
    heap.pop();
    const cost = heap.topCostValue;
    const node = heap.topNodeValue;
    const row = Math.floor(node / columns);
    const col = node % columns;
    for (const [dr, dc] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      const nr = row + dr;
      const nc = col + dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= columns) continue;
      const next = nr * columns + nc;
      if (settled[next] || biomes[nr][nc] !== "water") continue;
      settled[next] = 1;
      const level = Math.max(heights[nr][nc], cost);
      heights[nr][nc] = level;
      heap.push(level, next);
    }
  }
}

/** Routes, smooths, meanders, and carves the main stem; returns its stations. */
function carveMainRiver(
  seed: number,
  columns: number,
  rows: number,
  heights: number[][],
  biomes: Biome[][]
): River {
  const seat = seatSource(columns, rows, heights);
  const goal = edgeGoal(seat.edge, columns, rows);
  const path = routeFrom(columns, rows, heights, seat.row, seat.col, goal);
  const centerline = smoothCenterline(path);
  const meandered = applyMeander(seed, centerline, columns, rows, heights, 1);
  const stations = buildStations(seed, meandered, heights, 1, 1);
  carveValley(stations, columns, rows, heights, biomes);
  return stations;
}

/** The goal predicate for a source seated on `edge`: reach the opposite one. */
function edgeGoal(edge: Edge, columns: number, rows: number): Goal {
  switch (edge) {
    case "north":
      return (row: number) => row >= rows - 1;
    case "south":
      return (row: number) => row <= 0;
    case "west":
      return (_row: number, col: number) => col >= columns - 1;
    case "east":
      return (_row: number, col: number) => col <= 0;
  }
}

/**
 * Routes from a start cell to the first goal cell the search settles, over
 * the 8-connected grid. Step cost is flat; climbing above the current cell
 * costs `CLIMB_COST` per metre, so the path hugs valleys and pays for climbs
 * only when a detour would cost more — the river always reaches its goal edge
 * or junction, with no dead ends and no straight-corridor fallback.
 */
function routeFrom(
  columns: number,
  rows: number,
  heights: readonly (readonly number[])[],
  startRow: number,
  startCol: number,
  goal: Goal
): Point[] {
  const total = columns * rows;
  // Flattened elevation copy: values are bit-identical to the 2-D input,
  // but one typed-array read beats a nested-array lookup millions of times
  // per search.
  const flat = new Float64Array(total);
  for (let r = 0; r < rows; r++) {
    const source = heights[r];
    const base = r * columns;
    for (let c = 0; c < columns; c++) flat[base + c] = source[c];
  }
  const dist = new Float64Array(total).fill(Number.POSITIVE_INFINITY);
  const prev = new Int32Array(total).fill(-1);
  const settled = new Uint8Array(total);
  const heap = new MinHeap();
  const start = startRow * columns + startCol;
  dist[start] = 0;
  heap.push(0, start);

  let reached = -1;
  while (heap.size > 0) {
    heap.pop();
    const node = heap.topNodeValue;
    if (settled[node]) continue;
    settled[node] = 1;
    const row = Math.floor(node / columns);
    const col = node % columns;
    if (goal(row, col)) {
      reached = node;
      break;
    }
    const current = flat[node];
    for (let k = 0; k < 8; k++) {
      const dr = NEIGHBOR_DR[k];
      const dc = NEIGHBOR_DC[k];
      const nr = row + dr;
      const nc = col + dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= columns) continue;
      const next = nr * columns + nc;
      if (settled[next]) continue;
      const climb = Math.max(0, flat[next] - current);
      const diagonal = dr !== 0 && dc !== 0 ? Math.SQRT2 : 1;
      const cost = (STEP_COST + climb * CLIMB_COST) * diagonal;
      const candidate = dist[node] + cost;
      if (candidate < dist[next] - 1e-12) {
        dist[next] = candidate;
        prev[next] = node;
        heap.push(candidate, next);
      }
    }
  }

  // The grid is connected and every cost is finite, so the goal is always
  // settled; the guard keeps the types honest without changing behaviour.
  if (reached < 0) throw new Error("river routing found no goal cell");
  const path: Point[] = [];
  let node = reached;
  while (node !== -1) {
    path.push({ x: node % columns, y: Math.floor(node / columns) });
    node = prev[node];
  }
  path.reverse();
  return path;
}

/** The eight grid neighbours in a fixed order for deterministic relaxation,
 * held as parallel offsets so the search loop allocates nothing per step. */
const NEIGHBOR_DR: ReadonlyArray<number> = [-1, -1, -1, 0, 0, 1, 1, 1];
const NEIGHBOR_DC: ReadonlyArray<number> = [-1, 0, 1, -1, 1, -1, 0, 1];

/**
 * Seats the source: samples evenly spread candidate positions along every map
 * edge (corner-clear), scores each by neighbourhood elevation, and keeps the
 * global best so the river always begins in elevated terrain. Fixed edge and
 * sample order keep the choice deterministic without any random draws.
 */
function seatSource(
  columns: number,
  rows: number,
  heights: readonly (readonly number[])[]
): { row: number; col: number; edge: Edge } {
  let best = { row: 0, col: Math.floor(columns / 2), edge: "north" as Edge };
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const edge of EDGES) {
    const horizontal = edge === "north" || edge === "south";
    const span = horizontal ? columns : rows;
    const usable = Math.max(1, span - 2 * EDGE_MARGIN);
    for (let i = 0; i < SOURCE_SAMPLES; i++) {
      const offset =
        EDGE_MARGIN + Math.round((i * usable) / (SOURCE_SAMPLES - 1));
      // Sources sit on the edge cell itself so the carved channel always
      // meets the map border and the river reads as edge-to-edge.
      const cand = horizontal
        ? edge === "north"
          ? { row: 0, col: offset }
          : { row: rows - 1, col: offset }
        : edge === "west"
          ? { row: offset, col: 0 }
          : { row: offset, col: columns - 1 };
      const score = localElevation(heights, cand.row, cand.col);
      if (score > bestScore) {
        bestScore = score;
        best = { ...cand, edge };
      }
    }
  }
  return best;
}

/** Mean elevation in a 5x5 neighbourhood centred on a cell. */
function localElevation(
  heights: readonly (readonly number[])[],
  row: number,
  col: number
): number {
  const rows = heights.length;
  const columns = heights[0].length;
  let sum = 0;
  let count = 0;
  for (let r = row - 2; r <= row + 2; r++) {
    for (let c = col - 2; c <= col + 2; c++) {
      if (r < 0 || r >= rows || c < 0 || c >= columns) continue;
      sum += heights[r][c];
      count++;
    }
  }
  return count === 0 ? 0 : sum / count;
}

/**
 * Rounds the stepped routing path into a smooth centerline: repeated Laplacian
 * passes remove stair-step kinks while the endpoint anchors keep the source
 * and mouth pinned to their edges.
 */
function smoothCenterline(path: readonly Point[]): Point[] {
  if (path.length < 3) return path.map((p) => ({ x: p.x, y: p.y }));
  let points = path.map((p) => ({ x: p.x, y: p.y }));
  const first = { x: points[0].x, y: points[0].y };
  const last = {
    x: points[points.length - 1].x,
    y: points[points.length - 1].y,
  };
  for (let pass = 0; pass < 4; pass++) {
    const next: Point[] = [first];
    for (let i = 1; i < points.length - 1; i++) {
      const a = points[i - 1];
      const b = points[i];
      const c = points[i + 1];
      next.push({
        x: b.x + 0.25 * (a.x + c.x - 2 * b.x),
        y: b.y + 0.25 * (a.y + c.y - 2 * b.y),
      });
    }
    next.push(last);
    points = next;
  }
  return points;
}

/**
 * Overlays a smooth meander displacement on the centerline: a low-frequency
 * seeded wave whose amplitude tapers at both ends and damps on steep ground,
 * so direction changes gradually, curvature varies along the length, and no
 * stretch stays straight for long. Endpoints stay pinned.
 */
function applyMeander(
  seed: number,
  centerline: readonly Point[],
  columns: number,
  rows: number,
  heights: readonly (readonly number[])[],
  strength: number
): Point[] {
  const n = centerline.length;
  if (n < 8) return centerline.map((p) => ({ x: p.x, y: p.y }));
  const rand = createRng(seed, "terrain:rivers:meander");
  const phase = rand.next() * Math.PI * 2;
  const waves = 3 + rand.next() * 2;
  const secondaryPhase = rand.next() * Math.PI * 2;
  const ampBase = Math.min(5, Math.max(2.2, n * 0.035)) * strength;

  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    // Anchor both ends: displacement ramps in over the first and last 12%.
    const ramp = clamp(Math.min(t, 1 - t) / 0.12, 0, 1);
    const envelope = ramp * ramp * (3 - 2 * ramp);
    if (envelope <= 0) {
      out.push({ x: centerline[i].x, y: centerline[i].y });
      continue;
    }
    // Steep ground resists lateral swing: damp by the local gradient.
    const slope = gradientMagnitude(heights, centerline[i]);
    const damp = 1 / (1 + slope * 1.4);
    const primary = Math.sin(Math.PI * 2 * waves * t + phase);
    const secondary =
      0.4 * Math.sin(Math.PI * 2 * waves * 2.3 * t + secondaryPhase);
    const offset = ampBase * envelope * damp * (primary + secondary);
    // Displace along the local normal so bends stay smooth.
    const prevP = centerline[Math.max(0, i - 1)];
    const nextP = centerline[Math.min(n - 1, i + 1)];
    const tx = nextP.x - prevP.x;
    const ty = nextP.y - prevP.y;
    const len = Math.hypot(tx, ty) || 1;
    out.push({
      x: clamp(centerline[i].x + (-ty / len) * offset, 0, columns - 1),
      y: clamp(centerline[i].y + (tx / len) * offset, 0, rows - 1),
    });
  }
  return out;
}

/** Gradient magnitude (metres per cell) of the height field at a point. */
function gradientMagnitude(
  heights: readonly (readonly number[])[],
  p: Point
): number {
  const row = clamp(Math.round(p.y), 1, heights.length - 2);
  const col = clamp(Math.round(p.x), 1, heights[0].length - 2);
  const gx = (heights[row][col + 1] - heights[row][col - 1]) / 2;
  const gy = (heights[row + 1][col] - heights[row - 1][col]) / 2;
  return Math.hypot(gx, gy);
}

/**
 * Builds the carve stations along a centerline: uniform resampling, channel
 * half-width that grows downstream with a slow narrow/wide alternation, a
 * matching floodplain apron, and a bed profile that starts below the source
 * terrain and descends monotonically toward the mouth.
 */
function buildStations(
  seed: number,
  centerline: readonly Point[],
  heights: readonly (readonly number[])[],
  widthScale: number,
  depthScale: number
): River {
  const resampled = resampleUniform(centerline, 0.5);
  const n = resampled.length;
  if (n === 0) return [];
  const rand = createRng(seed, "terrain:rivers:width");
  const altPhase = rand.next() * Math.PI * 2;
  const altWaves = 2 + rand.next() * 2;

  // Bed: linear from just below the source terrain down toward datum, then
  // clamped by the running minimum of the terrain it has passed so the bed
  // never floats above ground and stays strictly descending.
  const startBed = Math.max(
    0.5,
    nearestHeight(heights, resampled[0]) - 3 * depthScale
  );
  const drop = Math.min(startBed, (9 + n * 0.02) * depthScale);
  const stations: River = [];
  let prefixMin = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    prefixMin = Math.min(prefixMin, nearestHeight(heights, resampled[i]));
    const linear = startBed - drop * t;
    const bed = Math.max(0, Math.min(linear, prefixMin));
    // Width: narrow upstream, wide downstream, alternating slowly along the way.
    const growth = CHANNEL_HALF_MIN + (CHANNEL_HALF_MAX - CHANNEL_HALF_MIN) * t;
    const alternate =
      1 + 0.22 * Math.sin(Math.PI * 2 * altWaves * t + altPhase);
    const halfWidth = Math.max(0.8, growth * alternate * widthScale);
    const apron = halfWidth + FLOODPLAIN_BASE + FLOODPLAIN_RATIO * halfWidth;
    stations.push({
      x: resampled[i].x,
      y: resampled[i].y,
      halfWidth,
      apron,
      bed,
    });
  }
  return stations;
}

/** Resamples a polyline to roughly uniform arc-length spacing. */
function resampleUniform(points: readonly Point[], spacing: number): Point[] {
  if (points.length === 0) return [];
  const out: Point[] = [{ x: points[0].x, y: points[0].y }];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (segLen === 0) continue;
    let walked = spacing - carry;
    while (walked <= segLen) {
      const t = walked / segLen;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      walked += spacing;
    }
    carry = segLen - (walked - spacing);
  }
  const tail = out[out.length - 1];
  const lastPoint = points[points.length - 1];
  if (Math.hypot(lastPoint.x - tail.x, lastPoint.y - tail.y) > spacing * 0.5) {
    out.push({ x: lastPoint.x, y: lastPoint.y });
  }
  return out;
}

/** Height of the cell nearest a fractional point. */
function nearestHeight(
  heights: readonly (readonly number[])[],
  p: Point
): number {
  const row = clamp(Math.round(p.y), 0, heights.length - 1);
  const col = clamp(Math.round(p.x), 0, heights[0].length - 1);
  return heights[row][col];
}

/**
 * Carves every valley into the heightmap and biomes.
 *
 * Each cell keeps the cut of the single nearest station (seen-set semantics
 * via a best-distance array), so overlapping bends never stack cuts. The
 * profile around each station is two zones: inside the channel half-width a
 * deep incised bed marked water; beyond it a gentle floodplain apron that
 * sinks shallowly below the surrounding land and is marked plains, wider on
 * every side than the water it carries.
 */
function carveValley(
  stations: readonly River[number][],
  columns: number,
  rows: number,
  heights: number[][],
  biomes: Biome[][]
): void {
  if (stations.length === 0) return;
  // Sparse coverage buffer over the stations' bounding neighbourhood.
  const minRow = Math.max(0, Math.floor(minOf(stations.map((s) => s.y))) - 12);
  const maxRow = Math.min(
    rows - 1,
    Math.ceil(maxOf(stations.map((s) => s.y))) + 12
  );
  const minCol = Math.max(0, Math.floor(minOf(stations.map((s) => s.x))) - 12);
  const maxCol = Math.min(
    columns - 1,
    Math.ceil(maxOf(stations.map((s) => s.x))) + 12
  );
  const width = maxCol - minCol + 1;
  const height = maxRow - minRow + 1;
  const bestDist = new Float64Array(width * height).fill(
    Number.POSITIVE_INFINITY
  );
  const bestStation = new Int32Array(width * height).fill(-1);

  for (let si = 0; si < stations.length; si++) {
    const s = stations[si];
    const reach = s.apron + 0.5;
    const r0 = Math.max(minRow, Math.floor(s.y - reach));
    const r1 = Math.min(maxRow, Math.ceil(s.y + reach));
    const c0 = Math.max(minCol, Math.floor(s.x - reach));
    const c1 = Math.min(maxCol, Math.ceil(s.x + reach));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const d = Math.hypot(c - s.x, r - s.y);
        if (d > s.apron) continue;
        const idx = (r - minRow) * width + (c - minCol);
        if (d < bestDist[idx]) {
          bestDist[idx] = d;
          bestStation[idx] = si;
        }
      }
    }
  }

  for (let r = minRow; r <= maxRow; r++) {
    for (let c = minCol; c <= maxCol; c++) {
      const idx = (r - minRow) * width + (c - minCol);
      const si = bestStation[idx];
      if (si < 0) continue;
      const s = stations[si];
      const d = bestDist[idx];
      if (d <= s.halfWidth) {
        // Incised channel: bank rise grows quadratically toward the water's
        // edge, so slopes are steepest near the channel as required. The cut
        // never raises ground — carving only lowers.
        const q = d / s.halfWidth;
        const target = Math.max(0, s.bed + BANK_RISE * q * q);
        if (target < heights[r][c]) heights[r][c] = target;
        biomes[r][c] = "water";
      } else {
        // Floodplain: ease from the bank top down to a shallow dish in the
        // surrounding land, flattening towards the outer apron edge.
        const span = Math.max(0.001, s.apron - s.halfWidth);
        const u = clamp((d - s.halfWidth) / span, 0, 1);
        const ease = u * u * (3 - 2 * u);
        const dish = FLOODPLAIN_CUT * (1 - ease);
        const base = s.bed + BANK_RISE;
        const target = Math.min(
          heights[r][c],
          base + (heights[r][c] - dish - base) * ease
        );
        if (Number.isFinite(target)) heights[r][c] = Math.max(0, target);
        if (biomes[r][c] !== "water") biomes[r][c] = "plains";
      }
    }
  }
}

function minOf(values: readonly number[]): number {
  let out = Number.POSITIVE_INFINITY;
  for (const v of values) out = Math.min(out, v);
  return out;
}

function maxOf(values: readonly number[]): number {
  let out = Number.NEGATIVE_INFINITY;
  for (const v of values) out = Math.max(out, v);
  return out;
}

/**
 * Traces a smaller tributary from a mid-elevation source and joins it into
 * the main stem at a point roughly halfway downstream. Its bed targets the
 * main channel's bed near the join so the two waters meet at sensible levels,
 * and its width and depth scale down so it reads as a side stream.
 */
function carveTributary(
  seed: number,
  columns: number,
  rows: number,
  heights: number[][],
  biomes: Biome[][],
  main: River
): void {
  if (main.length === 0) return;
  const rand = createRng(seed, "terrain:rivers:tributary:source");
  // Pick a source on the opposite bank region, well away from the mouth.
  const candidates: { row: number; col: number }[] = [];
  for (let attempt = 0; attempt < SOURCE_SAMPLES * 2; attempt++) {
    const row = rand.nextInt(EDGE_MARGIN + 4, rows - EDGE_MARGIN - 4);
    const col = rand.nextInt(EDGE_MARGIN + 4, columns - EDGE_MARGIN - 4);
    candidates.push({ row, col });
  }
  let best = candidates[0];
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const cand of candidates) {
    const elev = localElevation(heights, cand.row, cand.col);
    if (elev > bestScore) {
      bestScore = elev;
      best = cand;
    }
  }
  // Join somewhere in the middle third of the main stem.
  const joinIdx = Math.floor(main.length * (0.35 + 0.3 * rand.next()));
  const join = main[joinIdx];
  const path = routeFrom(
    columns,
    rows,
    heights,
    best.row,
    best.col,
    (row, col) => Math.hypot(col - join.x, row - join.y) <= 1.5
  );
  const centerline = smoothCenterline(path);
  const meandered = applyMeander(
    seed + 1,
    centerline,
    columns,
    rows,
    heights,
    0.7
  );
  const stations = buildStations(
    seed + 2,
    meandered,
    heights,
    TRIBUTARY_WIDTH_SCALE,
    TRIBUTARY_DEPTH_SCALE
  );
  // Pull the tributary bed towards the main channel's bed near the confluence
  // so the water surfaces connect without a step or a hanging delta.
  const joinBed = nearestHeight(heights, join) - BANK_RISE * 0.5;
  for (let i = 0; i < stations.length; i++) {
    const t = i / Math.max(1, stations.length - 1);
    const pull = Math.max(0, (t - 0.6) / 0.4);
    const eased = pull * pull * (3 - 2 * pull);
    stations[i] = {
      ...stations[i],
      bed:
        stations[i].bed * (1 - eased) +
        Math.min(stations[i].bed, joinBed) * eased,
    };
  }
  carveValley(stations, columns, rows, heights, biomes);
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}
