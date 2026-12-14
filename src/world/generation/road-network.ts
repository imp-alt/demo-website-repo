import type { NavEdge, NavEdgeKind, NavNode } from "../../nav/types.js";
import { isRoadEdgeKind } from "../../nav/types.js";
import type { TerrainData, TerrainQueries } from "../terrain/index.js";
import { createTerrainQueries } from "../terrain/index.js";
import { createRng, type Rng } from "./rng.js";
import {
  planTerrainRoute,
  resamplePolyline,
  smoothPolyline,
  type RoutePoint,
  type TerrainExtent,
} from "./route-planning.js";

/**
 * The seeded, destination-driven road network: instead of warping a grid,
 * the generator fixes destinations first (settlement anchors, district
 * centroids, parcel frontages), connects them with terrain-cost routes from
 * src/world/generation/route-planning.ts, and grows a street hierarchy
 * inside each destination — a ring-road core, collector chords aimed at
 * district sub-centers, and short local lanes ending at parcel frontages.
 * Rivers are cut into bank nodes spanned by bridge edges, every node carries
 * the terrain elevation sampled under it, dead ends longer than the limit
 * are pruned, and sidewalks line the street class. Pure: every random draw
 * comes from labelled streams over the seed and every geometric decision is
 * a function of the terrain queries, so one seed always yields a deep-equal
 * network and flat worlds ignore terrain entirely.
 */

/** Sampling resolution along a chord when searching for water cells. */
const WATER_SCAN_STEP = 0.25;

/** Sidewalk gap past the road-corridor half width. */
const SIDEWALK_GAP = 1.5;

/** Radius around an intersection anchor inside which a pavement may legally
 * meet a roadway; beyond it, a crossing walk chord drops the sidewalk.
 * Matches the consumer contract: intersection and crosswalk corner zones are
 * the designated points where pedestrians meet a roadway, and generation
 * must not produce pavements that contradict it. */
const SIDEWALK_CORNER_TOLERANCE = 7.9;

/** Coherence scale of the bow noise: one noise cell per this multiple of
 * blockSize, so neighbouring bows curve together instead of zigzagging. */
const NOISE_WAVELENGTH_FRACTION = 0.8;

/** Distance under which two acquired nodes collapse into one node id, so
 * trunks, rings, chords, and lanes meeting at a point share one junction. */
const MERGE_EPSILON = 0.75;

/** Target arc spacing between ring-core vertices; the count clamps around it. */
const RING_SPACING = 9;

/** Radial wobble of the ring core, as a half-fraction of its radius. */
const RING_WOBBLE = 0.28;

/** Longest dead-end chain tolerated before pruning removes it. Local
 * frontage lanes are built well under this, so pruning is a safety net. */
const DEAD_END_LIMIT = 30;

/** Shortest base-to-frontage lane worth emitting; nearer parcels already
 * touch the street they would hang a lane off. */
const STUB_MIN_LENGTH = 3;

/** Most frontage lanes grown for one destination; denser parcels serve
 * fewer lanes each rather than carpeting the block faces. */
const STUB_CAP = 24;

/** Arc length a frontage lane may not exceed once bowed and resampled; the
 * slack keeps every surviving dead end under {@link DEAD_END_LIMIT}. */
const STUB_MAX_ARC = 28;

/** Grid parameters whose jittered line scaffold the network reports back. */
export interface RoadNetworkParams {
  readonly columns: number;
  readonly rows: number;
  readonly blockSize: number;
  readonly jitterMax: number;
  readonly roadWidth: number;
}

/** One axis-aligned parcel rectangle a local frontage lane can end against. */
export interface RoadParcelRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** A meaningful endpoint the network must reach: a settlement anchor, a
 * district centroid, or another landmark position fixed at generation time. */
export interface RoadDestination {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  /** Service radius: the ring core and collectors scale with it. */
  readonly radius: number;
  /** District centers inside the destination that collector arcs aim at. */
  readonly subCenters?: readonly RoutePoint[];
  /** Parcels whose edges local frontage lanes terminate against. */
  readonly parcels?: readonly RoadParcelRect[];
}

/** Optional routing context; without destinations the network falls back to
 * a single central anchor so a bare call still yields one served town. */
export interface RoadNetworkContext {
  readonly destinations?: readonly RoadDestination[];
}

/** One generated road network: typed nodes, typed edges, and the line
 * coordinates the block partition builds upon. The lines are parcel
 * scaffold only — streets no longer run along them. */
export interface RoadNetworkLayout {
  /** Parcel-scaffold line x positions, ascending, centred on the origin. */
  readonly linesX: readonly number[];
  /** Parcel-scaffold line z positions, ascending, centred on the origin. */
  readonly linesZ: readonly number[];
  /** Road nodes: trunk junctions first, then per-destination hierarchies,
   * then sidewalk nodes. Order is a pure function of the seed. */
  readonly nodes: readonly NavNode[];
  /** Typed road edges: arterial / street / dirt / bridge classes, plus
   * parallel sidewalk edges with crossing connectors along the arterials
   * and streets. */
  readonly edges: readonly NavEdge[];
}

/** A polyline endpoint that is always a real node of the layout. */
interface Endpoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A flat roadway chord in the x/z plane, kept for sidewalk validation. */
interface Chord {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
}

/** Destination after anchoring: settled onto land, with defaults filled in. */
interface ResolvedDestination {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly subCenters: RoutePoint[];
  readonly parcels: readonly RoadParcelRect[];
}

/** Mutable emission state shared by every generation pass. */
interface NetworkState {
  readonly params: RoadNetworkParams;
  readonly queries: TerrainQueries;
  readonly terrain: TerrainData;
  readonly nodes: NavNode[];
  readonly edges: NavEdge[];
  readonly pool: NodePool;
  /** Slides a waterbound point onto adjacent land, deterministically. */
  readonly settle: (x: number, z: number) => { x: number; z: number };
  /** Creates a sidewalk-kind node at an offset position. */
  readonly sidewalkNode: (x: number, z: number) => Endpoint;
  readonly wanderNoise: (u: number, v: number) => number;
  readonly wavelength: number;
  readonly rand: Rng;
  readonly roadChords: Chord[];
  readonly sidewalkJobs: Endpoint[][];
  /** Hub nodes pruning must never remove, however dangling they look. */
  readonly protectedIds: Set<string>;
  edgeSeq: number;
  /** Contiguous arterial/street chord run waiting to become a sidewalk job. */
  run: Endpoint[] | null;
}

/** Acquires road nodes, merging positions that coincide within epsilon. */
interface NodePool {
  acquire(prefix: string, x: number, z: number): Endpoint;
}

/** Road-line coordinates for one axis, centred on the origin and displaced
 * by at most `jitterMax` per line. The draw order is fixed (ascending line
 * index), so the seeded stream stays reproducible. */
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
 * Jittered road-line coordinates for both axes, centred on the origin.
 * World generation places settlements and parcels on these lines first and
 * the road network reports the same values back, so block scaffold and
 * streets can never drift apart within one layout.
 */
export function gridLinePositions(
  seed: number,
  params: RoadNetworkParams
): { linesX: number[]; linesZ: number[] } {
  const lineRand = createRng(seed, "roads:lines");
  return {
    linesX: roadLinePositions(
      params.columns,
      params.blockSize,
      params.jitterMax,
      lineRand
    ),
    linesZ: roadLinePositions(
      params.rows,
      params.blockSize,
      params.jitterMax,
      lineRand
    ),
  };
}

/** Builds the destination-driven road network for one seed over one terrain. */
export function generateRoadNetwork(
  seed: number,
  params: RoadNetworkParams,
  terrain: TerrainData,
  context: RoadNetworkContext = {}
): RoadNetworkLayout {
  const queries = createTerrainQueries(terrain);
  const { linesX, linesZ } = gridLinePositions(seed, params);
  const internalRand = createRng(seed, "roads:internals");
  const organicRand = createRng(seed, "roads:organic");

  // The bow fields derive only from the seed and grid parameters, so they
  // are identical whether the terrain is flat, generated, or absent-water.
  const wavelength = params.blockSize * NOISE_WAVELENGTH_FRACTION;
  const gridHalf =
    ((Math.max(params.columns, params.rows) - 1) * params.blockSize) / 2;
  const extentHalf = gridHalf + 2 * wavelength;
  const wanderNoise = createValueNoise(
    organicRand,
    -extentHalf / wavelength,
    -extentHalf / wavelength,
    extentHalf / wavelength,
    extentHalf / wavelength
  );

  const nodes: NavNode[] = [];
  const edges: NavEdge[] = [];
  let nextSidewalkId = 0;
  const lift = (x: number, z: number): number => queries.heightAt(x, z);
  const state: NetworkState = {
    params,
    queries,
    terrain,
    nodes,
    edges,
    pool: createPool(nodes, lift),
    settle: (x, z) => snapOutOfWater(x, z, queries, terrain),
    sidewalkNode(x, z) {
      const id = `sidewalk-${nextSidewalkId++}`;
      const y = lift(x, z);
      nodes.push({ id, position: { x, y, z }, kind: "sidewalk" });
      return { id, x, y, z };
    },
    wanderNoise,
    wavelength,
    rand: internalRand,
    roadChords: [],
    sidewalkJobs: [],
    protectedIds: new Set(),
    edgeSeq: 0,
    run: null,
  };

  const extent: TerrainExtent = {
    minX: terrain.originX,
    maxX: terrain.originX + terrain.columns * terrain.cellSize,
    minZ: terrain.originZ,
    maxZ: terrain.originZ + terrain.rows * terrain.cellSize,
  };
  // Coarser than the terrain grid for big maps: the lattice only steers the
  // route, the emitted polyline is resampled finely enough to follow ground.
  const diagonal = Math.hypot(
    extent.maxX - extent.minX,
    extent.maxZ - extent.minZ
  );
  const plannerCellSize = clamp(Math.floor(diagonal / 96), 4, 12);
  const trunkSpacing = clamp(params.blockSize / 4, 6, 12);
  const coreSpacing = clamp(params.blockSize / 6, 4.5, 8);

  // Destinations are settled onto land once, so the planner endpoints, hub
  // nodes, and ring centers all agree on the exact same coordinates.
  const declared: readonly RoadDestination[] =
    context.destinations !== undefined && context.destinations.length > 0
      ? context.destinations
      : [fallbackDestination(params)];
  const destinations: ResolvedDestination[] = declared.map((dest) => {
    const anchor = state.settle(dest.x, dest.z);
    return {
      id: dest.id,
      x: anchor.x,
      z: anchor.z,
      radius: dest.radius,
      subCenters: (dest.subCenters ?? []).map((point) =>
        state.settle(point.x, point.z)
      ),
      parcels: dest.parcels ?? [],
    };
  });

  // Arterials: a minimum spanning tree over the destinations, each pair
  // routed along its least-cost terrain path — valleys and flats preferred,
  // water crossed only where detouring would be plainly worse.
  for (const [fromIndex, toIndex] of spanningTree(destinations)) {
    const from = destinations[fromIndex];
    const to = destinations[toIndex];
    if (from === undefined || to === undefined) continue;
    const route = planTerrainRoute(
      queries,
      extent,
      { x: from.x, z: from.z },
      { x: to.x, z: to.z },
      { cellSize: plannerCellSize }
    );
    const straight: RoutePoint[] = [
      { x: from.x, z: from.z },
      { x: to.x, z: to.z },
    ];
    const points = resamplePolyline(route ?? straight, trunkSpacing);
    emitPolyline(
      points,
      {
        prefix: "road-trunk",
        kind: "arterial",
        maxBridgeSpan: Number.POSITIVE_INFINITY,
      },
      state
    );
  }

  // Internal hierarchies, grown in declaration order off each anchor.
  for (const dest of destinations) {
    growDestination(dest, coreSpacing, state);
  }

  pruneOverlongDeadEnds(nodes, edges, DEAD_END_LIMIT, state.protectedIds);

  // Drop nodes nothing references any more: a wet run bridges over the ring
  // vertices it swallows, and those pre-acquired junctions must not linger
  // as orphan anchors for building doors.
  const roadReferenced = new Set<string>();
  for (const edge of edges) {
    roadReferenced.add(edge.from);
    roadReferenced.add(edge.to);
  }
  if (nodes.some((node) => !roadReferenced.has(node.id))) {
    const keptNodes = nodes.filter((node) => roadReferenced.has(node.id));
    nodes.length = 0;
    nodes.push(...keptNodes);
  }

  // Lay the arterial/street sidewalks once the full roadway chord set is
  // known: a curved roadway can sweep into a neighbour's sidewalk corridor,
  // and a pavement crossing a roadway away from an intersection corner is
  // dropped rather than routed through traffic.
  const survivors = new Set(nodes.map((node) => node.id));
  const roadDegree = new Map<string, number>();
  for (const edge of edges) {
    if (!isRoadEdgeKind(edge.kind)) continue;
    roadDegree.set(edge.from, (roadDegree.get(edge.from) ?? 0) + 1);
    roadDegree.set(edge.to, (roadDegree.get(edge.to) ?? 0) + 1);
  }
  const anchors: { x: number; z: number }[] = [];
  for (const node of nodes) {
    if (node.kind === "road" && (roadDegree.get(node.id) ?? 0) >= 2) {
      anchors.push({ x: node.position.x, z: node.position.z });
    }
  }
  for (const job of state.sidewalkJobs) {
    if (!job.every((point) => survivors.has(point.id))) continue;
    emitSidewalk(
      job,
      state,
      anchors,
      () => `road-walk-${state.edgeSeq++}`,
      () => `road-cross-${state.edgeSeq++}`
    );
  }

  return { linesX, linesZ, nodes, edges };
}

/**
 * Acquires road nodes with proximity merging: a position within
 * {@link MERGE_EPSILON} of an existing node reuses that node, so trunks,
 * rings, chords, and lanes meeting at one point share a single junction id
 * and the graph stays watertight. Bucketing by cell keeps lookup local.
 */
function createPool(
  nodes: NavNode[],
  lift: (x: number, z: number) => number
): NodePool {
  const buckets = new Map<string, Endpoint[]>();
  const keyOf = (cx: number, cz: number): string => `${cx}:${cz}`;
  let nextId = 0;
  return {
    acquire(prefix, x, z) {
      const cx = Math.floor(x / MERGE_EPSILON);
      const cz = Math.floor(z / MERGE_EPSILON);
      let best: Endpoint | null = null;
      let bestDistance = MERGE_EPSILON;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const bucket = buckets.get(keyOf(cx + dc, cz + dr));
          if (bucket === undefined) continue;
          for (const candidate of bucket) {
            const distance = Math.hypot(candidate.x - x, candidate.z - z);
            if (distance <= bestDistance) {
              best = candidate;
              bestDistance = distance;
            }
          }
        }
      }
      if (best !== null) return best;
      const y = lift(x, z);
      const endpoint: Endpoint = { id: `${prefix}-${nextId++}`, x, y, z };
      nodes.push({ id: endpoint.id, position: { x, y, z }, kind: "road" });
      const key = keyOf(cx, cz);
      const bucket = buckets.get(key);
      if (bucket === undefined) buckets.set(key, [endpoint]);
      else bucket.push(endpoint);
      return endpoint;
    },
  };
}

/** Central anchor used when the caller names no destinations. */
function fallbackDestination(params: RoadNetworkParams): RoadDestination {
  const span = (Math.min(params.columns, params.rows) - 1) * params.blockSize;
  return {
    id: "centre",
    x: 0,
    z: 0,
    radius: Math.max(params.blockSize, span / 2),
  };
}

/**
 * Minimum spanning tree over the destination anchors (Prim's algorithm):
 * the fewest arterials that still connect every destination to every other
 * transitively. Ties break on the lower index, so the tree is a pure
 * function of the positions.
 */
function spanningTree(
  points: readonly { x: number; z: number }[]
): [number, number][] {
  const count = points.length;
  if (count < 2) return [];
  const inTree = new Array<boolean>(count).fill(false);
  const nearest = new Array<number>(count).fill(Number.POSITIVE_INFINITY);
  const from = new Array<number>(count).fill(-1);
  nearest[0] = 0;
  const treeEdges: [number, number][] = [];
  for (let iter = 0; iter < count; iter++) {
    let picked = -1;
    for (let i = 0; i < count; i++) {
      if (inTree[i]) continue;
      if (picked === -1 || nearest[i] < nearest[picked]) picked = i;
    }
    if (picked === -1) break;
    inTree[picked] = true;
    const parent = from[picked];
    if (parent >= 0) treeEdges.push([parent, picked]);
    for (let other = 0; other < count; other++) {
      if (inTree[other]) continue;
      const distance = Math.hypot(
        points[other].x - points[picked].x,
        points[other].z - points[picked].z
      );
      if (distance < nearest[other]) {
        nearest[other] = distance;
        from[other] = picked;
      }
    }
  }
  return treeEdges;
}

/** Per-emission knobs for one logical street. */
interface EmitOptions {
  readonly prefix: string;
  readonly kind: NavEdgeKind;
  /** Largest straight-line distance a single bridged water run may span.
   * 0 refuses wet chords outright (local lanes); Infinity bridges any run
   * (arterial trunks, whose connectivity depends on the crossing). When any
   * run exceeds the cap the whole polyline is skipped, so interior streets
   * never swallow open water with one absurd span. */
  readonly maxBridgeSpan: number;
  /** Receives every endpoint this emission created or reused. */
  readonly collect?: Endpoint[];
}

/**
 * Emits one flat polyline as dry chains joined at bank-node bridges wherever
 * water forces a crossing. Chords are scanned at {@link WATER_SCAN_STEP}, so
 * a wet endpoint always makes its adjoining chords wet and never joins a dry
 * chain. Street-class chords accumulate into a sidewalk run flushed at piece
 * boundaries and at the end of the emission. When a wet run outgrows
 * {@link EmitOptions.maxBridgeSpan} the whole polyline is skipped — no node
 * is created for it.
 */
function emitPolyline(
  flat: readonly RoutePoint[],
  options: EmitOptions,
  state: NetworkState
): void {
  const count = flat.length;
  if (count < 2) return;
  const wet: boolean[] = [];
  for (let i = 0; i + 1 < count; i++) {
    wet.push(segmentTouchesWater(flat[i], flat[i + 1], state.queries));
  }
  if (Number.isFinite(options.maxBridgeSpan)) {
    let i = 0;
    while (i < count - 1) {
      if (!wet[i]) {
        i++;
        continue;
      }
      const start = i;
      while (i < count - 1 && wet[i]) i++;
      const span = Math.hypot(
        flat[i].x - flat[start].x,
        flat[i].z - flat[start].z
      );
      if (span > options.maxBridgeSpan) {
        flushRun(state);
        return;
      }
    }
  }
  let i = 0;
  while (i + 1 < count) {
    if (!wet[i]) {
      const start = i;
      while (i + 1 < count && !wet[i]) i++;
      emitDryChain(flat.slice(start, i + 1), options, state);
    } else {
      let end = i;
      while (end + 1 < count && wet[end]) end++;
      emitBridge(flat[i], flat[end], state);
      i = end;
    }
  }
  flushRun(state);
}

/** Acquires and links one dry chain of points as classified road edges. */
function emitDryChain(
  points: readonly RoutePoint[],
  options: EmitOptions,
  state: NetworkState
): void {
  const endpoints: Endpoint[] = [];
  for (const point of points) {
    const endpoint = state.pool.acquire(options.prefix, point.x, point.z);
    endpoints.push(endpoint);
    options.collect?.push(endpoint);
  }
  for (let i = 0; i + 1 < endpoints.length; i++) {
    const a = endpoints[i];
    const b = endpoints[i + 1];
    // Coincident resample samples collapse to one node; a zero-length edge
    // would only confuse consumers.
    if (a.id === b.id) continue;
    state.edges.push({
      id: `road-edge-${state.edgeSeq++}`,
      from: a.id,
      to: b.id,
      kind: options.kind,
    });
    state.roadChords.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
    noteRun(state, a, b, options.kind);
  }
}

/** Bridges one wet run between its flanking points. The flanks are exactly
 * the polyline points the adjoining dry chains end on, so acquiring them here
 * merges onto those chains and the deck lands flush at both banks; settling
 * the ends onto land instead would displace them off the chain geometry and
 * strand one side of the crossing. */
function emitBridge(
  from: RoutePoint,
  to: RoutePoint,
  state: NetworkState
): void {
  const fromEndpoint = state.pool.acquire("road-bank", from.x, from.z);
  const toEndpoint = state.pool.acquire("road-bank", to.x, to.z);
  flushRun(state);
  if (fromEndpoint.id === toEndpoint.id) return;
  state.edges.push({
    id: `road-bridge-${state.edgeSeq++}`,
    from: fromEndpoint.id,
    to: toEndpoint.id,
    kind: "bridge",
  });
}

/** Accumulates contiguous arterial or street chords into the pending
 * sidewalk run: both classes carry pedestrian traffic far enough that a
 * pavement belongs beside them, while dirt frontage lanes stay rural. */
function noteRun(
  state: NetworkState,
  from: Endpoint,
  to: Endpoint,
  kind: NavEdgeKind
): void {
  if (kind !== "street" && kind !== "arterial") {
    flushRun(state);
    return;
  }
  if (state.run === null) state.run = [from];
  state.run.push(to);
}

/** Hands the accumulated street run to the deferred sidewalk pass. */
function flushRun(state: NetworkState): void {
  if (state.run !== null && state.run.length >= 2) {
    state.sidewalkJobs.push(state.run);
  }
  state.run = null;
}

/**
 * Grows one destination's internal hierarchy: a wobbling ring-road core, one
 * or two arterial chords through the hub (the anchor every trunk lands on),
 * collector arcs bending out toward district sub-centers, and short local
 * lanes ending at parcel frontages. Every element either closes on itself or
 * joins the ring/hub at both ends, so the only leaves the destination ever
 * creates are the frontage-lane tips.
 */
function growDestination(
  dest: ResolvedDestination,
  coreSpacing: number,
  state: NetworkState
): void {
  const { params, rand, queries } = state;
  const center: RoutePoint = { x: dest.x, z: dest.z };
  const noiseAt = (x: number, z: number): number =>
    state.wanderNoise(x / state.wavelength, z / state.wavelength) * 2 - 1;
  const hub = state.pool.acquire("road-hub", center.x, center.z);
  state.protectedIds.add(hub.id);

  // Ring core: a closed loop around the hub, so it contributes cycles rather
  // than dead ends. Interior streets may bridge narrow water but never open
  // water: a wet run wider than the cap forces the ring to shrink, and a ring
  // that still finds one is not grown at all — the destination then keeps its
  // trunk junctions alone rather than spanning a lake or hanging arcs off a
  // bank.
  const bridgeCap = params.blockSize * 1.5;
  const phase = rand.next() * 2 * Math.PI;
  let radius = clamp(
    dest.radius * 0.8,
    params.blockSize * 0.7,
    params.blockSize * 4
  );
  let ringPoints: RoutePoint[] = [];
  let ringViable = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const vertexCount = clamp(
      Math.round((2 * Math.PI * radius) / RING_SPACING),
      12,
      40
    );
    const points: RoutePoint[] = [];
    for (let k = 0; k < vertexCount; k++) {
      const angle = phase + (k * 2 * Math.PI) / vertexCount;
      const wobble =
        radius *
        (1 + RING_WOBBLE * noiseAt(Math.cos(angle), Math.sin(angle)) * 0.5);
      points.push({
        x: center.x + Math.cos(angle) * wobble,
        z: center.z + Math.sin(angle) * wobble,
      });
    }
    ringPoints = points;
    ringViable = worstWetSpan(points, true, queries) <= bridgeCap;
    if (ringViable) break;
    radius *= 0.78;
  }
  if (!ringViable) return;

  // Core chords: bowed legs hub↔ring landing exactly on both, giving the
  // destination its one or two arterials through the heart. Targets are
  // restricted to vertices whose two adjoining ring segments stay dry, so a
  // chord always lands on a vertex the ring emission actually materialises —
  // a leg aimed at a swallowed vertex dangles off nothing and prunes away,
  // which can strand the whole ring. A leg whose widest wet run the interior
  // cap cannot bridge is dropped; a destination left with no attachable leg
  // is not grown at all, because a ring its chords cannot reach would strand
  // the district on an island.
  const chordCount = dest.radius >= params.blockSize * 1.5 ? 2 : 1;
  const baseAngle = rand.next() * Math.PI;
  const dryVertex = (index: number): boolean => {
    const n = ringPoints.length;
    const prev = ringPoints[(index - 1 + n) % n]!;
    const here = ringPoints[index]!;
    const next = ringPoints[(index + 1) % n]!;
    return (
      !segmentTouchesWater(prev, here, queries) &&
      !segmentTouchesWater(here, next, queries)
    );
  };
  const dryIndices: number[] = [];
  for (let k = 0; k < ringPoints.length; k++) {
    if (dryVertex(k)) dryIndices.push(k);
  }
  const nearestDryRingIndex = (angle: number): number | null => {
    let best: number | null = null;
    let bestDistance = Infinity;
    for (const index of dryIndices) {
      const point = ringPoints[index]!;
      const direction = Math.atan2(point.z - center.z, point.x - center.x);
      const delta = direction - angle;
      const distance = Math.abs(
        ((delta + Math.PI * 3) % (Math.PI * 2)) - Math.PI
      );
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    }
    return best;
  };
  const chordLegs: RoutePoint[][] = [];
  for (let c = 0; c < chordCount; c++) {
    const angle = baseAngle + c * (Math.PI / 2 + (rand.next() - 0.5) * 0.8);
    const endIndexA = nearestDryRingIndex(angle);
    const endIndexB = nearestDryRingIndex(angle + Math.PI);
    if (endIndexA === null || endIndexB === null || endIndexA === endIndexB)
      continue;
    for (const target of [ringPoints[endIndexA], ringPoints[endIndexB]]) {
      const control = bowControl(
        center,
        target,
        noiseAt((center.x + target.x) / 2, (center.z + target.z) / 2)
      );
      const leg = resamplePolyline(
        smoothPolyline([center, control, target]),
        coreSpacing
      );
      if (worstWetSpan(leg, false, queries) > bridgeCap) continue;
      chordLegs.push(leg);
    }
  }
  if (chordLegs.length === 0) return;

  const ringEndpoints = ringPoints.map((point) =>
    state.pool.acquire("road-ring", point.x, point.z)
  );
  emitPolyline(
    [...ringPoints, ringPoints[0]],
    { prefix: "road-ring", kind: "street", maxBridgeSpan: bridgeCap },
    state
  );
  const localEndpoints: Endpoint[] = [...ringEndpoints];

  for (const leg of chordLegs) {
    emitPolyline(
      leg,
      {
        prefix: "road-core",
        kind: "street",
        maxBridgeSpan: bridgeCap,
        collect: localEndpoints,
      },
      state
    );
  }

  // Collectors: arcs from the ring past a district sub-center and back to the
  // far side of the ring, gathering traffic out of the interior districts.
  const halfTurn = Math.max(2, Math.round(ringPoints.length / 2));
  for (const sub of dest.subCenters.slice(0, 4)) {
    if (Math.hypot(sub.x - center.x, sub.z - center.z) < radius * 0.4) continue;
    const startIndex = nearestRingIndex(
      ringPoints,
      center,
      Math.atan2(sub.z - center.z, sub.x - center.x)
    );
    const jump = halfTurn + rand.nextInt(-2, 3);
    const endIndex = (startIndex + jump) % ringPoints.length;
    const arc = resamplePolyline(
      smoothPolyline([ringPoints[startIndex], sub, ringPoints[endIndex]]),
      coreSpacing
    );
    emitPolyline(
      arc,
      {
        prefix: "road-collector",
        kind: "street",
        maxBridgeSpan: bridgeCap,
        collect: localEndpoints,
      },
      state
    );
  }

  // Frontage lanes: short locals from the nearest street node to a parcel
  // edge midpoint. They are the only leaves the hierarchy creates, capped
  // well under the dead-end limit, and never bridged — a lane touching water
  // is simply not grown.
  const parcels = dest.parcels;
  if (parcels.length === 0 || localEndpoints.length === 0) return;
  const stride = Math.max(1, Math.ceil(parcels.length / STUB_CAP));
  const usedTips = new Set<string>();
  const maxStubLength = clamp(params.blockSize * 0.55, 12, STUB_MAX_ARC);
  for (let index = 0; index < parcels.length; index += stride) {
    const parcel = parcels[index];
    if (parcel === undefined) continue;
    const tip = frontageTip(parcel, rand.nextInt(0, 4));
    const tipKey = `${Math.round(tip.x * 4)}:${Math.round(tip.z * 4)}`;
    if (usedTips.has(tipKey)) continue;
    let base: Endpoint | null = null;
    let bestDistance = Infinity;
    for (const candidate of localEndpoints) {
      const distance = Math.hypot(candidate.x - tip.x, candidate.z - tip.z);
      if (distance >= STUB_MIN_LENGTH && distance < bestDistance) {
        base = candidate;
        bestDistance = distance;
      }
    }
    if (base === null || bestDistance > maxStubLength) continue;
    const control = bowControl(base, tip, noiseAt(tip.x, tip.z) * 0.6);
    const lane = resamplePolyline(smoothPolyline([base, control, tip]), 4);
    if (arcLength(lane) > STUB_MAX_ARC) continue;
    const touchesWater = lane.some((point, i) =>
      i + 1 < lane.length
        ? segmentTouchesWater(point, lane[i + 1], queries)
        : false
    );
    if (touchesWater) continue;
    emitPolyline(
      lane,
      { prefix: "road-front", kind: "dirt", maxBridgeSpan: 0 },
      state
    );
    usedTips.add(tipKey);
  }
}

/** Midpoint of one of a parcel rectangle's four edges — a frontage point. */
function frontageTip(parcel: RoadParcelRect, edge: number): RoutePoint {
  const midX = (parcel.minX + parcel.maxX) / 2;
  const midZ = (parcel.minZ + parcel.maxZ) / 2;
  switch (edge) {
    case 0:
      return { x: midX, z: parcel.minZ };
    case 1:
      return { x: parcel.maxX, z: midZ };
    case 2:
      return { x: midX, z: parcel.maxZ };
    default:
      return { x: parcel.minX, z: midZ };
  }
}

/** Index of the ring vertex whose direction from the center matches `angle`. */
function nearestRingIndex(
  ring: readonly RoutePoint[],
  center: RoutePoint,
  angle: number
): number {
  let best = 0;
  let bestDifference = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const difference = Math.abs(
      angleDifference(
        Math.atan2(ring[i].z - center.z, ring[i].x - center.x),
        angle
      )
    );
    if (difference < bestDifference) {
      best = i;
      bestDifference = difference;
    }
  }
  return best;
}

/** Smallest absolute difference between two angles, in radians. */
function angleDifference(a: number, b: number): number {
  let delta = a - b;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  return delta;
}

/** Control point for a gentle bow from a to b: the midpoint offset
 * perpendicular to the chord by signed noise, scaled by chord length. */
function bowControl(a: RoutePoint, b: RoutePoint, signed: number): RoutePoint {
  const mx = (a.x + b.x) / 2;
  const mz = (a.z + b.z) / 2;
  const length = Math.max(1e-9, Math.hypot(b.x - a.x, b.z - a.z));
  const amplitude = clamp(length * 0.12, 1.5, 8) * signed;
  return {
    x: mx - ((b.z - a.z) / length) * amplitude,
    z: mz + ((b.x - a.x) / length) * amplitude,
  };
}

/** Total arc length of a polyline. */
function arcLength(points: readonly RoutePoint[]): number {
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    total += Math.hypot(
      points[i + 1].x - points[i].x,
      points[i + 1].z - points[i].z
    );
  }
  return total;
}

/** Widest straight-line distance between the dry flanks of any contiguous
 * water run along a polyline; 0 when no chord touches water. `closed` joins
 * the last point back to the first, so a ring measures its seam too. */
function worstWetSpan(
  points: readonly RoutePoint[],
  closed: boolean,
  queries: TerrainQueries
): number {
  const chords = closed ? points.length : points.length - 1;
  let worst = 0;
  let i = 0;
  while (i < chords) {
    const a = points[i % points.length];
    const b = points[(i + 1) % points.length];
    if (!segmentTouchesWater(a, b, queries)) {
      i++;
      continue;
    }
    const start = i;
    while (
      i < chords &&
      segmentTouchesWater(
        points[i % points.length],
        points[(i + 1) % points.length],
        queries
      )
    ) {
      i++;
    }
    const from = points[start % points.length];
    const to = points[i % points.length];
    worst = Math.max(worst, Math.hypot(to.x - from.x, to.z - from.z));
  }
  return worst;
}

/**
 * Safety net for the destination contract: a dead-end chain longer than
 * `limit` that reaches neither a junction nor a protected hub is removed,
 * node and edge together, so no segment leads nowhere. Construction keeps
 * every frontage lane under the limit and hubs always carry chords, so this
 * rarely fires; protected chains are never touched because removing them
 * could orphan a trunk.
 */
function pruneOverlongDeadEnds(
  nodes: NavNode[],
  edges: NavEdge[],
  limit: number,
  protectedIds: ReadonlySet<string>
): void {
  for (let pass = 0; pass < 8; pass++) {
    const byId = new Map<string, NavNode>();
    for (const node of nodes) byId.set(node.id, node);
    const adjacency = new Map<string, { edge: NavEdge; other: string }[]>();
    const addTo = (id: string, edge: NavEdge, other: string): void => {
      const list = adjacency.get(id);
      if (list === undefined) adjacency.set(id, [{ edge, other }]);
      else list.push({ edge, other });
    };
    for (const edge of edges) {
      if (!isRoadEdgeKind(edge.kind)) continue;
      addTo(edge.from, edge, edge.to);
      addTo(edge.to, edge, edge.from);
    }
    const removableEdges = new Set<string>();
    const removableNodes = new Set<string>();
    for (const leaf of nodes) {
      if (leaf.kind !== "road") continue;
      const incident = adjacency.get(leaf.id);
      if (incident === undefined || incident.length !== 1) continue;
      // Walk the pendant chain until a junction, a leaf tip, a protected hub,
      // or the end of the graph, measuring as it goes.
      const chainEdges: NavEdge[] = [];
      const chainNodes: string[] = [leaf.id];
      let previous = leaf.id;
      let cursor = incident[0].other;
      let length = 0;
      let safeTerminus = false;
      for (let hop = 0; hop <= nodes.length; hop++) {
        const step = (adjacency.get(cursor) ?? []).find(
          (entry) =>
            entry.other === previous && !removableEdges.has(entry.edge.id)
        );
        if (step === undefined) break;
        const fromNode = byId.get(previous);
        const toNode = byId.get(cursor);
        if (fromNode === undefined || toNode === undefined) break;
        length += Math.hypot(
          toNode.position.x - fromNode.position.x,
          toNode.position.z - fromNode.position.z
        );
        chainEdges.push(step.edge);
        chainNodes.push(cursor);
        if (protectedIds.has(cursor)) {
          safeTerminus = true;
          break;
        }
        const degree = adjacency.get(cursor)?.length ?? 0;
        if (degree >= 3) {
          safeTerminus = true;
          break;
        }
        if (degree <= 1) break;
        const onward = (adjacency.get(cursor) ?? []).find(
          (entry) =>
            entry.other !== previous && !removableEdges.has(entry.edge.id)
        );
        if (onward === undefined) break;
        previous = cursor;
        cursor = onward.other;
      }
      // A chain ending at another leaf with no junction between hangs off
      // nothing legal when it outgrows the limit; drop it whole.
      if (safeTerminus || length <= limit) continue;
      for (const edge of chainEdges) removableEdges.add(edge.id);
      for (const id of chainNodes) removableNodes.add(id);
    }
    if (removableEdges.size === 0) return;
    const keptEdges = edges.filter((edge) => !removableEdges.has(edge.id));
    edges.length = 0;
    edges.push(...keptEdges);
    const referenced = new Set<string>();
    for (const edge of keptEdges) {
      referenced.add(edge.from);
      referenced.add(edge.to);
    }
    const keptNodes = nodes.filter(
      (node) => !removableNodes.has(node.id) || referenced.has(node.id)
    );
    nodes.length = 0;
    nodes.push(...keptNodes);
  }
}

/** Clamps a value into the inclusive range [min, max]. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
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
 * Lays a sidewalk polyline parallel to a street run, offset to the left of
 * each point's local travel direction so it follows the roadway's curve, and
 * ties every roadway node along the run to its pavement with a crossing edge
 * so pedestrians can reach it from the road graph. Dropped entirely when a
 * river runs between the roadway and its offset, or when a walk chord would
 * cross a roadway away from an intersection corner — organic curvature can
 * sweep one run's pavement into a neighbour's traffic lane, and pedestrians
 * must only ever meet a roadway at a crossing.
 */
function emitSidewalk(
  points: readonly Endpoint[],
  state: NetworkState,
  anchors: readonly { x: number; z: number }[],
  walkEdgeId: () => string,
  crossEdgeId: () => string
): void {
  if (points.length < 2) return;
  const offset = state.params.roadWidth / 2 + SIDEWALK_GAP;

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
    return state.settle(point.x - dz * offset, point.z + dx * offset);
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
  if (chords.some(([a, b]) => segmentTouchesWater(a, b, state.queries))) return;
  let crossesRoadwayAwayFromCorner = false;
  for (let i = 0; i + 1 < positions.length; i++) {
    for (const chord of state.roadChords) {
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
    state.sidewalkNode(pos.x, pos.z)
  );
  // Every roadway node along the run — not just the two ends — gets a
  // crossing connector: streets carry resampled inserts, a door may anchor
  // to one mid-span, and without a connector there the citizen would walk
  // the roadway past its own pavement.
  for (let i = 0; i < walked.length; i++) {
    state.edges.push({
      id: crossEdgeId(),
      from: points[i].id,
      to: walked[i].id,
      kind: "crossing",
    });
    if (i + 1 < walked.length) {
      state.edges.push({
        id: walkEdgeId(),
        from: walked[i].id,
        to: walked[i + 1].id,
        kind: "sidewalk",
      });
    }
  }
}
