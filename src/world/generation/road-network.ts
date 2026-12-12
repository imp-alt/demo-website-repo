import type { NavEdge, NavEdgeKind, NavNode } from "../../nav/types.js";
import type { TerrainData, TerrainQueries } from "../terrain/index.js";
import { createTerrainQueries } from "../terrain/index.js";
import { createRng, type Rng } from "./rng.js";

/**
 * The seeded, terrain-aware road network: a jittered base grid whose central
 * segments are subdivided for a density gradient, classified into a road
 * hierarchy by distance from the map centre, routed around rivers with bank
 * nodes and bridge-class edges, and lined with sidewalks in the street band.
 * Pure: every random draw comes from labelled streams over the seed, so one
 * seed always yields a deep-equal network.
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

/** Perpendicular wander of an inserted node, as a fraction of jitterMax. */
const ORGANIC_JITTER_FRACTION = 0.5;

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
  const organic = createRng(seed, "roads:organic");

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

  // Base intersection nodes, snapped out of river cells so no road node ever
  // stands in water; the snap direction is deterministic per position.
  const base: Endpoint[][] = [];
  for (let r = 0; r < params.rows; r++) {
    const row: Endpoint[] = [];
    for (let c = 0; c < params.columns; c++) {
      const settled = snapOutOfWater(linesX[c], linesZ[r], queries, terrain);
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

  // Emit spans: bridges verbatim, dry spans classified, subdivided toward the
  // centre, and — in the street band — lined with parallel sidewalks.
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
      organic,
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
    }
    if (kind === "street") {
      emitSidewalk(
        points,
        params,
        sink,
        settle,
        queries,
        edges,
        () => `road-walk-${edgeSeq++}`,
        () => `road-cross-${edgeSeq++}`
      );
    }
  }

  return { linesX, linesZ, nodes, edges };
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

/** The hierarchy class a segment earns from its midpoint's distance. */
function roadClassFor(midDistance: number): NavEdgeKind {
  if (midDistance <= HIGHWAY_RADIUS) return "highway";
  if (midDistance <= ARTERIAL_RADIUS) return "arterial";
  if (midDistance <= STREET_RADIUS) return "street";
  return "dirt";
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
 * Splits a dry span into its rendered polyline: highways into three parts and
 * arterials into two for the density gradient, everything else left whole.
 * Inserted points wander perpendicular to the span by a seeded fraction of
 * jitterMax so the network reads organic rather than machine-straight.
 */
function subdivide(
  span: Span,
  kind: NavEdgeKind,
  params: RoadNetworkParams,
  rand: Rng,
  sink: NodeSink,
  settle: (x: number, z: number) => { x: number; z: number },
  queries: TerrainQueries
): Endpoint[] {
  const length = Math.hypot(span.to.x - span.from.x, span.to.z - span.from.z);
  const parts = kind === "highway" ? 3 : kind === "arterial" ? 2 : 1;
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
  if (parts === 1 || length < params.blockSize * MIN_SUBDIVIDE_FACTOR) {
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
    // The wander draw happens unconditionally so the stream stays aligned;
    // a candidate dragging either neighbouring chord into water falls back
    // to the on-line point, and a slot finding no dry spot is simply skipped.
    const wander =
      rand.nextFloat(-1, 1) * params.jitterMax * ORGANIC_JITTER_FRACTION;
    const onLine = {
      x: start.x + dx * length * t,
      z: start.z + dz * length * t,
    };
    const candidates = [
      settle(onLine.x - dz * wander, onLine.z + dx * wander),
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

/**
 * Lays a sidewalk polyline parallel to a street span, offset to the left of
 * travel direction, and ties both of its ends to the roadway with crossing
 * edges so pedestrians can reach it from the road graph.
 */
function emitSidewalk(
  points: readonly Endpoint[],
  params: RoadNetworkParams,
  sink: NodeSink,
  settle: (x: number, z: number) => { x: number; z: number },
  queries: TerrainQueries,
  edges: NavEdge[],
  walkEdgeId: () => string,
  crossEdgeId: () => string
): void {
  if (points.length < 2) return;
  const first = points[0];
  const last = points[points.length - 1];
  const length = Math.max(1e-9, Math.hypot(last.x - first.x, last.z - first.z));
  const dx = (last.x - first.x) / length;
  const dz = (last.z - first.z) / length;
  const offset = params.roadWidth / 2 + SIDEWALK_GAP;
  const offsetX = -dz * offset;
  const offsetZ = dx * offset;

  // Validate the whole run before creating anything: a river running between
  // the roadway and its parallel offset drops the sidewalk entirely rather
  // than leaving a connector or walk edge crossing water.
  const positions = points.map((p) => settle(p.x + offsetX, p.z + offsetZ));
  type Flat = { x: number; z: number };
  const chords: [Flat, Flat][] = [
    [first, positions[0]],
    ...positions
      .slice(0, -1)
      .map((p, i): [Flat, Flat] => [p, positions[i + 1]]),
    [last, positions[positions.length - 1]],
  ];
  if (chords.some(([a, b]) => segmentTouchesWater(a, b, queries))) return;

  const walked: Endpoint[] = positions.map((pos) =>
    sink.sidewalk(pos.x, pos.z)
  );
  edges.push({
    id: crossEdgeId(),
    from: first.id,
    to: walked[0].id,
    kind: "crossing",
  });
  for (let i = 0; i + 1 < walked.length; i++) {
    edges.push({
      id: walkEdgeId(),
      from: walked[i].id,
      to: walked[i + 1].id,
      kind: "sidewalk",
    });
  }
  edges.push({
    id: crossEdgeId(),
    from: last.id,
    to: walked[walked.length - 1].id,
    kind: "crossing",
  });
}
