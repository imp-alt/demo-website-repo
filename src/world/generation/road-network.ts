import type { NavEdge, NavEdgeKind, NavNode } from "../../nav/types.js";
import type { TerrainData, TerrainQueries } from "../terrain/index.js";
import { createTerrainQueries } from "../terrain/index.js";
import { createRng, type Rng } from "./rng.js";

/**
 * The seeded, terrain-aware road network: a smoothly warped intersection
 * skeleton whose spans are emitted as organically curving polylines — large
 * tapered perpendicular wander sampled from coherent value noise, subdivided
 * toward the centre for the density gradient, classified into a road
 * hierarchy by distance from the map centre, routed around rivers with bank
 * nodes and bridge-class edges, and lined with sidewalks in the street band.
 * Pure: every random draw comes from labelled streams over the seed and the
 * warp derives only from seed, indices, and grid parameters — never from
 * terrain data — so one seed always yields a deep-equal network, and a flat
 * world is unaffected by whether terrain is attached.
 */

/** Distance within which a segment midpoint becomes highway class. */
const HIGHWAY_RADIUS = 30;

/** Distance beyond highway within which a midpoint becomes arterial class. */
const ARTERIAL_RADIUS = 60;

/** Distance beyond arterial within which a midpoint becomes street class. */
const STREET_RADIUS = 92;

/** Dry land kept between a bridge end and the nearest water sample. */
const BANK_MARGIN = 3;

/** Sampling resolution along a segment when searching for water cells. */
const WATER_SCAN_STEP = 0.25;

/** A base segment shorter than this fraction of blockSize is not subdivided. */
const MIN_SUBDIVIDE_FACTOR = 0.5;

/** Sidewalk gap past the road-corridor half width. */
const SIDEWALK_GAP = 1.5;

/** Radius around an intersection anchor inside which a pavement may legally
 * meet a roadway; beyond it, a crossing walk chord drops the sidewalk.
 * Matches the consumer contract: intersection and crosswalk corner zones are
 * the designated points where pedestrians meet a roadway, and generation
 * must not produce pavements that contradict it. */
const SIDEWALK_CORNER_TOLERANCE = 7.9;

/** Intersection displacement amplitude, as a fraction of blockSize,
 * clamped into [2, 8] world units. Moves base intersections off their grid
 * points coherently so blocks read irregular rather than machined. */
const INTERSECTION_WARP_FRACTION = 0.15;
const INTERSECTION_WARP_MIN = 2;
const INTERSECTION_WARP_MAX = 8;

/** Peak perpendicular wander of a subdivided span, as a fraction of
 * blockSize, clamped into the [8, 12] unit organic band. Every inserted
 * node reaches at least {@link WANDER_FLOOR} of this at its envelope peak. */
const WANDER_PEAK_FRACTION = 0.25;
const WANDER_PEAK_MIN = 8;
const WANDER_PEAK_MAX = 12;
const WANDER_FLOOR = 0.9;

/** Coherence scale of the wander noise: one noise cell per this multiple
 * of blockSize, so neighbouring spans curve together instead of zigzagging. */
const NOISE_WAVELENGTH_FRACTION = 0.8;

/** Water-scan passes allowed on one span before degrading it to a bridge. */
const MAX_CUT_PASSES = 4;

/** Grid parameters the network reproduces the classic block skeleton from. */
export interface RoadNetworkParams {
  readonly columns: number;
  readonly rows: number;
  readonly blockSize: number;
  readonly jitterMax: number;
  readonly roadWidth: number;
}

/** One generated road network: typed nodes, typed edges, and the line
 * coordinates the block partition builds upon. */
export interface RoadNetworkLayout {
  /** Base-grid line x positions, ascending, centred on the origin. */
  readonly linesX: readonly number[];
  /** Base-grid line z positions, ascending, centred on the origin. */
  readonly linesZ: readonly number[];
  /** Road nodes: base intersections first (row-major), then derived nodes. */
  readonly nodes: readonly NavNode[];
  /** Typed road edges: highway / arterial / street / dirt / bridge, plus
   * parallel sidewalk edges with crossing connectors at their ends. */
  readonly edges: readonly NavEdge[];
}

/** A polyline endpoint that is always a real node of the layout. */
interface Endpoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** One dry or bridged span between two endpoints of a base segment. */
interface Span {
  readonly from: Endpoint;
  readonly to: Endpoint;
  readonly bridge: boolean;
}

/** Creates derived nodes (banks, subdivisions, sidewalks) on demand. */
interface NodeSink {
  /** A road-kind node at a settled position; used for banks and inserts. */
  road(idPrefix: string, x: number, z: number): Endpoint;
  /** A sidewalk-kind node at an offset position. */
  sidewalk(x: number, z: number): Endpoint;
}

/** Builds the hierarchical road network for one seed over one terrain. */
export function generateRoadNetwork(
  seed: number,
  params: RoadNetworkParams,
  terrain: TerrainData
): RoadNetworkLayout {
  const queries = createTerrainQueries(terrain);
  const lineRand = createRng(seed, "roads:lines");
  const warpRand = createRng(seed, "roads:warp");
  const organicRand = createRng(seed, "roads:organic");

  const linesX = roadLinePositions(
    params.columns,
    params.blockSize,
    params.jitterMax,
    lineRand
  );
  const linesZ = roadLinePositions(
    params.rows,
    params.blockSize,
    params.jitterMax,
    lineRand
  );

  // The warp fields derive only from the seed and grid parameters, so they
  // are identical whether the terrain is flat, generated, or absent-water.
  const wavelength = params.blockSize * NOISE_WAVELENGTH_FRACTION;
  const warpAmp = clamp(
    params.blockSize * INTERSECTION_WARP_FRACTION,
    INTERSECTION_WARP_MIN,
    INTERSECTION_WARP_MAX
  );
  const wanderPeak = clamp(
    params.blockSize * WANDER_PEAK_FRACTION,
    WANDER_PEAK_MIN,
    WANDER_PEAK_MAX
  );
  const cellsPerBlock = 1 / NOISE_WAVELENGTH_FRACTION;
  const extentHalf =
    ((Math.max(params.columns, params.rows) - 1) * params.blockSize) / 2 +
    warpAmp +
    wanderPeak +
    wavelength;
  const intersectionWarpX = createValueNoise(
    warpRand,
    0,
    0,
    (params.columns - 1) * cellsPerBlock,
    (params.rows - 1) * cellsPerBlock
  );
  const intersectionWarpZ = createValueNoise(
    warpRand,
    0,
    0,
    (params.columns - 1) * cellsPerBlock,
    (params.rows - 1) * cellsPerBlock
  );
  const wanderNoise = createValueNoise(
    organicRand,
    -extentHalf / wavelength,
    -extentHalf / wavelength,
    extentHalf / wavelength,
    extentHalf / wavelength
  );

  const nodes: NavNode[] = [];
  const edges: NavEdge[] = [];
  let nextId = 0;
  const lift = (x: number, z: number): number => queries.heightAt(x, z);
  /** Slides any derived point off a river cell so dry geometry stays dry. */
  const settle = (x: number, z: number): { x: number; z: number } =>
    snapOutOfWater(x, z, queries, terrain);
  const sink: NodeSink = {
    road(idPrefix, x, z) {
      const id = `${idPrefix}-${nextId++}`;
      const y = lift(x, z);
      nodes.push({ id, position: { x, y, z }, kind: "road" });
      return { id, x, y, z };
    },
    sidewalk(x, z) {
      const id = `sidewalk-${nextId++}`;
      const y = lift(x, z);
      nodes.push({ id, position: { x, y, z }, kind: "sidewalk" });
      return { id, x, y, z };
    },
  };

  // Base intersection nodes: each grid point displaced by the coherent warp
  // field, then snapped out of river cells so no road node ever stands in
  // water; the snap direction is deterministic per position.
  const base: Endpoint[][] = [];
  for (let r = 0; r < params.rows; r++) {
    const row: Endpoint[] = [];
    for (let c = 0; c < params.columns; c++) {
      const warpedX =
        linesX[c] +
        (intersectionWarpX(c * cellsPerBlock, r * cellsPerBlock) * 2 - 1) *
          warpAmp;
      const warpedZ =
        linesZ[r] +
        (intersectionWarpZ(c * cellsPerBlock, r * cellsPerBlock) * 2 - 1) *
          warpAmp;
      const settled = snapOutOfWater(warpedX, warpedZ, queries, terrain);
      const id = `road-${r}-${c}`;
      const y = lift(settled.x, settled.z);
      nodes.push({
        id,
        position: { x: settled.x, y, z: settled.z },
        kind: "road",
      });
      row.push({ id, x: settled.x, y, z: settled.z });
    }
    base.push(row);
  }

  // Cut every base segment at water: alternating dry spans and bridge spans
  // between bank nodes, so no non-bridge edge ever touches a water cell.
  const spans: Span[] = [];
  for (let r = 0; r < params.rows; r++) {
    for (let c = 0; c < params.columns; c++) {
      if (c + 1 < params.columns) {
        cutSegment(base[r][c], base[r][c + 1], queries, settle, sink, spans, 0);
      }
      if (r + 1 < params.rows) {
        cutSegment(base[r][c], base[r + 1][c], queries, settle, sink, spans, 0);
      }
    }
  }

  // Emit spans: bridges verbatim, dry spans classified, curved toward the
  // centre for the density gradient. Street sidewalks are deferred to a
  // second pass so every roadway chord exists when they are validated.
  const roadChords: Chord[] = [];
  const sidewalkJobs: readonly Endpoint[][] = [];
  let edgeSeq = 0;
  for (const span of spans) {
    if (span.bridge) {
      edges.push({
        id: `road-bridge-${edgeSeq++}`,
        from: span.from.id,
        to: span.to.id,
        kind: "bridge",
      });
      continue;
    }
    const midDistance = Math.hypot(
      (span.from.x + span.to.x) / 2,
      (span.from.z + span.to.z) / 2
    );
    const kind = roadClassFor(midDistance);
    const points = subdivide(
      span,
      kind,
      params,
      wanderNoise,
      wavelength,
      wanderPeak,
      sink,
      settle,
      queries
    );
    for (let i = 0; i + 1 < points.length; i++) {
      edges.push({
        id: `road-edge-${edgeSeq++}`,
        from: points[i].id,
        to: points[i + 1].id,
        kind,
      });
      roadChords.push({
        ax: points[i].x,
        az: points[i].z,
        bx: points[i + 1].x,
        bz: points[i + 1].z,
      });
    }
    if (kind === "street") {
      sidewalkJobs.push(points);
    }
  }

  // Lay the street-band sidewalks once the full roadway chord set is known:
  // a curved roadway can sweep into a neighbour's sidewalk corridor, and a
  // pavement crossing a roadway away from an intersection corner is dropped
  // rather than routed through traffic.
  const roadDegree = new Map<string, number>();
  for (const edge of edges) {
    if (edge.kind === "sidewalk" || edge.kind === "crossing") continue;
    roadDegree.set(edge.from, (roadDegree.get(edge.from) ?? 0) + 1);
    roadDegree.set(edge.to, (roadDegree.get(edge.to) ?? 0) + 1);
  }
  const anchors: { x: number; z: number }[] = [];
  for (const node of nodes) {
    if (node.kind === "road" && (roadDegree.get(node.id) ?? 0) >= 2) {
      anchors.push({ x: node.position.x, z: node.position.z });
    }
  }
  for (const points of sidewalkJobs) {
    emitSidewalk(
      points,
      params,
      sink,
      settle,
      queries,
      roadChords,
      anchors,
      edges,
      () => `road-walk-${edgeSeq++}`,
      () => `road-cross-${edgeSeq++}`
    );
  }

  return { linesX, linesZ, nodes, edges };
}

/** A flat roadway chord in the x/z plane, kept for sidewalk validation. */
interface Chord {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
}

/** Clamps a value into the inclusive range [min, max]. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Road-line coordinates for one axis, centred on the origin and displaced by
 * at most `jitterMax` per line. The draw order is fixed (ascending line
 * index), so the seeded stream stays reproducible.
 */
function roadLinePositions(
  count: number,
  blockSize: number,
  jitterMax: number,
  rand: Rng
): number[] {
  const start = (-(count - 1) * blockSize) / 2;
  const positions: number[] = [];
  for (let i = 0; i < count; i++) {
    positions.push(
      start + i * blockSize + rand.nextFloat(-jitterMax, jitterMax)
    );
  }
  return positions;
}

/**
 * A coherent value-noise sampler over the rectangle [minU,maxU]×[minV,maxV]
 * in lattice units: uniform values fill a padded integer lattice in fixed
 * row-major draw order, and sampling bilinearly interpolates with a smooth
 * ease so nearby query points return nearby values. Curves built from it
 * bend together instead of zigzagging.
 */
function createValueNoise(
  rand: Rng,
  minU: number,
  minV: number,
  maxU: number,
  maxV: number
): (u: number, v: number) => number {
  const i0 = Math.floor(minU) - 1;
  const j0 = Math.floor(minV) - 1;
  const width = Math.max(2, Math.ceil(maxU) - i0 + 2);
  const height = Math.max(2, Math.ceil(maxV) - j0 + 2);
  const values: number[] = [];
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      values.push(rand.next());
    }
  }
  const at = (i: number, j: number): number => values[j * width + i];
  return (u, v) => {
    const fu = u - i0;
    const fv = v - j0;
    const ci = Math.min(width - 2, Math.max(0, Math.floor(fu)));
    const cj = Math.min(height - 2, Math.max(0, Math.floor(fv)));
    const tu = clamp01(fu - ci);
    const tv = clamp01(fv - cj);
    const top = at(ci, cj) + (at(ci + 1, cj) - at(ci, cj)) * tu;
    const bottom = at(ci, cj + 1) + (at(ci + 1, cj + 1) - at(ci, cj + 1)) * tu;
    return top + (bottom - top) * tv;
  };
}

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

/** The hierarchy class a segment earns from its midpoint's distance. */
function roadClassFor(midDistance: number): NavEdgeKind {
  if (midDistance <= HIGHWAY_RADIUS) return "highway";
  if (midDistance <= ARTERIAL_RADIUS) return "arterial";
  if (midDistance <= STREET_RADIUS) return "street";
  return "dirt";
}

/** Subdivision part count per class: denser near the centre keeps the
 * band-density gradient monotonic while every class still curves. */
function partsFor(kind: NavEdgeKind): number {
  if (kind === "highway") return 5;
  if (kind === "arterial") return 3;
  if (kind === "street") return 2;
  return 1;
}

/** True when the terrain marks a world position as river. */
function isWater(x: number, z: number, queries: TerrainQueries): boolean {
  return queries.biomeAt(x, z) === "water";
}

/**
 * Slides a waterbound point along +x/−x alternately until it rests on land,
 * keeping the detour small and the choice identical across runs. A point that
 * finds no land inside the extent stays put.
 */
function snapOutOfWater(
  x: number,
  z: number,
  queries: TerrainQueries,
  terrain: TerrainData
): { x: number; z: number } {
  if (!isWater(x, z, queries)) return { x, z };
  const maxX = terrain.originX + terrain.columns * terrain.cellSize;
  const minX = terrain.originX;
  const step = terrain.cellSize / 4;
  const limit = Math.hypot(
    terrain.columns * terrain.cellSize,
    terrain.rows * terrain.cellSize
  );
  for (let s = step; s <= limit; s += step) {
    if (x + s <= maxX && !isWater(x + s, z, queries)) return { x: x + s, z };
    if (x - s >= minX && !isWater(x - s, z, queries)) return { x: x - s, z };
  }
  return { x, z };
}

/**
 * Splits one base segment at every water run it crosses. Each run widens by
 * BANK_MARGIN into a bridge zone, overlapping zones merge, and the span is
 * cut into alternating dry and bridge pieces sharing one bank node per
 * boundary, so no non-bridge edge ever reaches within the margin of water.
 * Every dry piece is rescanned; after MAX_CUT_PASSES a stubborn dry piece is
 * declared a bridge rather than left touching water.
 */
function cutSegment(
  from: Endpoint,
  to: Endpoint,
  queries: TerrainQueries,
  settle: (x: number, z: number) => { x: number; z: number },
  sink: NodeSink,
  out: Span[],
  pass: number
): void {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  const runs = findWaterRuns(from, to, queries);
  if (runs.length === 0 || pass >= MAX_CUT_PASSES) {
    out.push({ from, to, bridge: runs.length > 0 });
    return;
  }

  // Water zones along the span, widened by the dry margin and merged where
  // they touch so pieces strictly alternate dry / bridge / dry.
  const zones: { start: number; end: number }[] = [];
  for (const run of runs) {
    const start = Math.max(0, run.start - BANK_MARGIN);
    const end = Math.min(length, run.end + BANK_MARGIN);
    const previous = zones[zones.length - 1];
    if (previous !== undefined && start <= previous.end) {
      previous.end = Math.max(previous.end, end);
    } else {
      zones.push({ start, end });
    }
  }

  const bounds = uniqueSorted([
    0,
    ...zones.flatMap((zone) => [zone.start, zone.end]),
    length,
  ]);
  const isBridge = (distance: number): boolean =>
    zones.some((zone) => distance > zone.start && distance < zone.end);

  // One bank node per internal boundary, shared by the two pieces meeting
  // there so dry spans and bridges join at identical node ids.
  const endpointAt = (distance: number): Endpoint => {
    if (distance <= 0) return from;
    if (distance >= length) return { id: to.id, x: to.x, y: to.y, z: to.z };
    const p = atDistance(from, to, distance);
    const landed = settle(p.x, p.z);
    return sink.road("road-bank", landed.x, landed.z);
  };
  const boundsEndpoints = bounds.map(endpointAt);

  for (let k = 0; k + 1 < bounds.length; k++) {
    const a = boundsEndpoints[k];
    const b = boundsEndpoints[k + 1];
    if (Math.hypot(b.x - a.x, b.z - a.z) < 1e-6) continue;
    if (isBridge((bounds[k] + bounds[k + 1]) / 2)) {
      out.push({ from: a, to: b, bridge: true });
      continue;
    }
    const innerRuns = findWaterRuns(a, b, queries);
    if (innerRuns.length > 0) {
      cutSegment(a, b, queries, settle, sink, out, pass + 1);
    } else {
      out.push({ from: a, to: b, bridge: false });
    }
  }
}

/** Sorted unique distances, ascending, duplicates removed. */
function uniqueSorted(values: readonly number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const unique: number[] = [];
  for (const value of sorted) {
    if (unique.length === 0 || value - unique[unique.length - 1] > 1e-9) {
      unique.push(value);
    }
  }
  return unique;
}

/** Contiguous water intervals along a segment, as distances from `from`. */
function findWaterRuns(
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  queries: TerrainQueries
): { start: number; end: number }[] {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  if (length < 1e-9) return [];
  const steps = Math.max(1, Math.ceil(length / WATER_SCAN_STEP));
  const stepLength = length / steps;
  const runs: { start: number; end: number }[] = [];
  let runStart: number | null = null;
  for (let i = 0; i <= steps; i++) {
    const p = atDistance(from, to, i * stepLength);
    const water = isWater(p.x, p.z, queries);
    if (water && runStart === null) runStart = i * stepLength;
    if (!water && runStart !== null) {
      runs.push({ start: runStart, end: (i - 1) * stepLength });
      runStart = null;
    }
  }
  if (runStart !== null) runs.push({ start: runStart, end: length });
  return runs;
}

/** True when any sampled point of the straight chord a→b sits on water. */
function segmentTouchesWater(
  a: { x: number; z: number },
  b: { x: number; z: number },
  queries: TerrainQueries
): boolean {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < 1e-9) return false;
  const steps = Math.max(1, Math.ceil(length / WATER_SCAN_STEP));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (isWater(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, queries)) {
      return true;
    }
  }
  return false;
}

/** The point `distance` units along the segment from `from` to `to`. */
function atDistance(
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  distance: number
): {
  x: number;
  y: number;
  z: number;
} {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  if (length < 1e-9) return { x: from.x, y: from.y, z: from.z };
  const t = distance / length;
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    z: from.z + (to.z - from.z) * t,
  };
}

/**
 * Turns a dry span into its rendered polyline: several inserted points along
 * a smooth perpendicular offset — coherent noise scaled by a sine envelope
 * that vanishes at both endpoints, floored at three quarters of the peak
 * wander — so the span bows well clear of the straight chord while landing
 * exactly on both endpoints. Highways take the most inserts, then arterials,
 * then everything else, keeping the density gradient monotonic. Every
 * candidate chord is validated against water; a chain that still touches
 * water degrades to the undivided dry span the water cut already proved
 * clean.
 */
function subdivide(
  span: Span,
  kind: NavEdgeKind,
  params: RoadNetworkParams,
  wander: (u: number, v: number) => number,
  wavelength: number,
  wanderPeak: number,
  sink: NodeSink,
  settle: (x: number, z: number) => { x: number; z: number },
  queries: TerrainQueries
): Endpoint[] {
  const length = Math.hypot(span.to.x - span.from.x, span.to.z - span.from.z);
  const parts = partsFor(kind);
  const start: Endpoint = {
    id: span.from.id,
    x: span.from.x,
    y: span.from.y,
    z: span.from.z,
  };
  const end: Endpoint = {
    id: span.to.id,
    x: span.to.x,
    y: span.to.y,
    z: span.to.z,
  };
  if (parts < 2 || length < params.blockSize * MIN_SUBDIVIDE_FACTOR) {
    return [start, end];
  }
  const dx = (span.to.x - span.from.x) / length;
  const dz = (span.to.z - span.from.z) / length;
  // Insertion positions are chosen and validated before any node exists, so
  // a rejected candidate never leaves an orphan node behind.
  const inserts: { x: number; z: number }[] = [];
  const chain: { x: number; z: number }[] = [{ x: start.x, z: start.z }];
  const endPt = { x: end.x, z: end.z };
  for (let i = 1; i < parts; i++) {
    const t = i / parts;
    const onLine = {
      x: start.x + dx * length * t,
      z: start.z + dz * length * t,
    };
    // The envelope zeroes the wander at both endpoints and stays shallow
    // near them, so chords leaving an intersection hug the straight line and
    // do not sweep into a neighbour's corner; the floor keeps mid-span
    // deviation inside the organic band even where the noise crosses zero.
    const sine = Math.sin(Math.PI * t);
    const envelope = sine * sine;
    const signed = wander(onLine.x / wavelength, onLine.z / wavelength) * 2 - 1;
    const magnitude =
      wanderPeak * (WANDER_FLOOR + (1 - WANDER_FLOOR) * Math.abs(signed));
    // The side alternates with the noise sign while the magnitude keeps its
    // floor, so a zero-crossing flips direction instead of cancelling the bow.
    const direction = signed < 0 ? -1 : 1;
    const offset = direction * magnitude * envelope;
    const candidates = [
      settle(onLine.x - dz * offset, onLine.z + dx * offset),
      settle(onLine.x, onLine.z),
    ];
    for (const cand of candidates) {
      const prev = chain[chain.length - 1];
      if (
        !segmentTouchesWater(prev, cand, queries) &&
        !segmentTouchesWater(cand, endPt, queries)
      ) {
        inserts.push(cand);
        chain.push(cand);
        break;
      }
    }
  }
  // Final pass over the real chords: anything still touching water degrades
  // to the undivided dry span, which the water cut already proved clean.
  const full = [{ x: start.x, z: start.z }, ...inserts, endPt];
  const clean = full.every((p, i) =>
    i + 1 < full.length ? !segmentTouchesWater(p, full[i + 1], queries) : true
  );
  if (!clean) return [start, end];
  const points: Endpoint[] = [start];
  for (const cand of inserts) {
    points.push(sink.road("road-node", cand.x, cand.z));
  }
  points.push(end);
  return points;
}

/** Where the two open segments cross at interior points of both, else null.
 * Shared endpoints and collinear touching never count, so chords meeting at
 * an intersection node stay valid. */
function properCrossing(
  a1: { x: number; z: number },
  a2: { x: number; z: number },
  b1: { x: number; z: number },
  b2: { x: number; z: number }
): { x: number; z: number } | null {
  const rx = a2.x - a1.x;
  const rz = a2.z - a1.z;
  const sx = b2.x - b1.x;
  const sz = b2.z - b1.z;
  const denominator = rx * sz - rz * sx;
  if (Math.abs(denominator) < 1e-12) return null;
  const qx = b1.x - a1.x;
  const qz = b1.z - a1.z;
  const t = (qx * sz - qz * sx) / denominator;
  const u = (qx * rz - qz * rx) / denominator;
  const epsilon = 1e-9;
  if (!(t > epsilon && t < 1 - epsilon && u > epsilon && u < 1 - epsilon)) {
    return null;
  }
  return { x: a1.x + rx * t, z: a1.z + rz * t };
}

/**
 * Lays a sidewalk polyline parallel to a street span, offset to the left of
 * each point's local travel direction so it follows the roadway's curve,
 * and ties every roadway node along the span to its pavement with a crossing
 * edge so pedestrians can reach it from the road graph. Dropped entirely
 * when a river runs between the roadway and its offset, or when a walk chord
 * would cross a roadway away from an intersection corner — organic curvature
 * can sweep one span's pavement into a neighbour's traffic lane, and
 * pedestrians must only ever meet a roadway at a crossing.
 */
function emitSidewalk(
  points: readonly Endpoint[],
  params: RoadNetworkParams,
  sink: NodeSink,
  settle: (x: number, z: number) => { x: number; z: number },
  queries: TerrainQueries,
  roadChords: readonly Chord[],
  anchors: readonly { x: number; z: number }[],
  edges: NavEdge[],
  walkEdgeId: () => string,
  crossEdgeId: () => string
): void {
  if (points.length < 2) return;
  const offset = params.roadWidth / 2 + SIDEWALK_GAP;

  // Local normal per point: the average of the two adjoining segment
  // directions, so the sidewalk bends with the roadway instead of cutting
  // across its chords. Endpoints use their single adjoining segment.
  const positions = points.map((point, index) => {
    const before = points[Math.max(0, index - 1)];
    const after = points[Math.min(points.length - 1, index + 1)];
    const length = Math.max(
      1e-9,
      Math.hypot(after.x - before.x, after.z - before.z)
    );
    const dx = (after.x - before.x) / length;
    const dz = (after.z - before.z) / length;
    return settle(point.x - dz * offset, point.z + dx * offset);
  });
  type Flat = { x: number; z: number };
  // Every emitted chord is scanned for water: each connector (roadway node
  // to its offset pavement node) plus each walk chord along the pavement.
  const chords: [Flat, Flat][] = [
    ...positions.map((pos, index): [Flat, Flat] => [points[index], pos]),
    ...positions
      .slice(0, -1)
      .map((p, i): [Flat, Flat] => [p, positions[i + 1]]),
  ];
  if (chords.some(([a, b]) => segmentTouchesWater(a, b, queries))) return;
  let crossesRoadwayAwayFromCorner = false;
  for (let i = 0; i + 1 < positions.length; i++) {
    for (const chord of roadChords) {
      const hit = properCrossing(
        positions[i],
        positions[i + 1],
        { x: chord.ax, z: chord.az },
        { x: chord.bx, z: chord.bz }
      );
      if (hit === null) continue;
      const nearCorner = anchors.some(
        (anchor) =>
          Math.hypot(anchor.x - hit.x, anchor.z - hit.z) <=
          SIDEWALK_CORNER_TOLERANCE
      );
      if (!nearCorner) {
        crossesRoadwayAwayFromCorner = true;
        break;
      }
    }
    if (crossesRoadwayAwayFromCorner) break;
  }
  if (crossesRoadwayAwayFromCorner) return;

  const walked: Endpoint[] = positions.map((pos) =>
    sink.sidewalk(pos.x, pos.z)
  );
  // Every roadway node along the span — not just the two ends — gets a
  // crossing connector: spans carry subdivision inserts, a door may anchor
  // to one mid-span, and without a connector there the citizen would walk
  // the roadway past its own pavement.
  for (let i = 0; i < walked.length; i++) {
    edges.push({
      id: crossEdgeId(),
      from: points[i].id,
      to: walked[i].id,
      kind: "crossing",
    });
    if (i + 1 < walked.length) {
      edges.push({
        id: walkEdgeId(),
        from: walked[i].id,
        to: walked[i + 1].id,
        kind: "sidewalk",
      });
    }
  }
}
