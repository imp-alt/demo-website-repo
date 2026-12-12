import type { NavGraph } from "../../nav/types.js";
import { isRoadEdgeKind } from "../../nav/types.js";
import type {
  CityTrafficState,
  RushWindow,
  SegmentCongestionState,
  TrafficOptions,
} from "./traffic-types.js";
import {
  DEFAULT_MIN_SPEED_FACTOR,
  DEFAULT_RUSH_WINDOWS,
  DEFAULT_SATURATION_DENSITY,
  roadSegmentKey,
} from "./traffic-types.js";

/** One drivable road segment of a navigation graph. */
interface Segment {
  /** The stable undirected key shared with VehicleSystem. */
  readonly id: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly length: number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Normalises an hour of day into [0, 24). */
function normalizeHour(hour: number): number {
  return ((hour % 24) + 24) % 24;
}

/** True when `hour` falls inside the half-open window, wrapping supported. */
function isInWindow(hour: number, window: RushWindow): boolean {
  const h = normalizeHour(hour);
  const start = normalizeHour(window.startHour);
  const end = normalizeHour(window.endHour);
  if (start === end) {
    return false;
  }
  return start < end ? h >= start && h < end : h >= start || h < end;
}

/** True when every window entry is well-formed. */
function isValidWindows(windows: readonly RushWindow[]): boolean {
  return windows.every(
    (window) =>
      window !== null &&
      typeof window === "object" &&
      isFiniteNumber(window.startHour) &&
      isFiniteNumber(window.endHour) &&
      isFiniteNumber(window.intensity) &&
      window.intensity > 0
  );
}

function distance(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number }
): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Extracts the road segments from a navigation graph, deduplicated. */
function buildSegments(graph: NavGraph): Segment[] {
  const positions = new Map<string, { x: number; y: number; z: number }>();
  for (const node of graph.nodes) {
    positions.set(node.id, node.position);
  }

  const segments: Segment[] = [];
  const seen = new Set<string>();
  for (const edge of graph.edges) {
    if (!isRoadEdgeKind(edge.kind)) {
      continue;
    }
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    if (!from || !to) {
      // Dangling edge reference — it cannot carry traffic.
      continue;
    }
    const id = roadSegmentKey(edge.from, edge.to);
    if (seen.has(id)) {
      // Parallel edges between the same node pair share one segment.
      continue;
    }
    seen.add(id);
    segments.push({
      id,
      fromNodeId: edge.from,
      toNodeId: edge.to,
      length: distance(from, to),
    });
  }
  return segments;
}

/**
 * Traffic congestion on the road network: a per-segment metric that rises
 * with vehicle density and slows the vehicles driving on it.
 *
 * Segments are the road-kind edges of a navigation graph, keyed by one
 * stable undirected node-pair key (`roadSegmentKey`) that VehicleSystem
 * uses for the segment a traveling vehicle currently occupies, so both
 * sides always agree on identity. Real vehicle load arrives through
 * `recordSegmentLoad`, typically once per simulated tick; the hour of day
 * arrives through `setTimeOfDay`. During configured rush-hour windows —
 * the commute peaks around the work day — each segment additionally
 * carries virtual demand load, so commuting hours show measurably heavier
 * traffic than midday with the very same vehicles on the streets.
 *
 * Congestion is derived, never random: it saturates below 1 as density
 * grows, and the speed factor floors at `minSpeedFactor` so even a fully
 * congested segment keeps travel progressing. Every mutation refuses
 * invalid input without changing any state, and queries are pure functions
 * of the recorded load and the current hour.
 */
export class TrafficSystem {
  private readonly segments: readonly Segment[];
  private readonly segmentIndex: ReadonlyMap<string, Segment>;
  private readonly rushWindows: readonly RushWindow[];
  private readonly saturationDensity: number;
  private readonly minSpeedFactor: number;
  private hour = 0;
  private lastLoad: ReadonlyMap<string, number> = new Map();

  constructor(graph: NavGraph, options?: TrafficOptions) {
    this.segments = buildSegments(graph);
    this.segmentIndex = new Map(this.segments.map((s) => [s.id, s]));

    const requestedWindows = options?.rushWindows;
    this.rushWindows =
      requestedWindows !== undefined &&
      Array.isArray(requestedWindows) &&
      isValidWindows(requestedWindows)
        ? [...requestedWindows]
        : [...DEFAULT_RUSH_WINDOWS];

    const saturation = options?.saturationDensity;
    this.saturationDensity =
      isFiniteNumber(saturation) && saturation > 0
        ? saturation
        : DEFAULT_SATURATION_DENSITY;

    const minFactor = options?.minSpeedFactor;
    this.minSpeedFactor =
      isFiniteNumber(minFactor) && minFactor > 0 && minFactor <= 1
        ? minFactor
        : DEFAULT_MIN_SPEED_FACTOR;
  }

  /**
   * Sets the hour of day [0, 24) the traffic state is evaluated for,
   * normalising out-of-range hours. A non-finite hour changes nothing and
   * returns false.
   */
  setTimeOfDay(hour: number): boolean {
    if (!isFiniteNumber(hour)) {
      return false;
    }
    this.hour = normalizeHour(hour);
    return true;
  }

  /**
   * Records how many real vehicles occupy each segment key this tick,
   * replacing the previous load wholesale. Keys must be known segments and
   * counts non-negative finite numbers; anything else refuses the whole
   * record and leaves the previous load intact, returning false.
   */
  recordSegmentLoad(load: ReadonlyMap<string, number>): boolean {
    for (const [segmentId, count] of load) {
      if (!this.segmentIndex.has(segmentId)) {
        return false;
      }
      if (!isFiniteNumber(count) || count < 0) {
        return false;
      }
    }
    this.lastLoad = new Map(load);
    return true;
  }

  /** Whether the current hour falls inside any configured rush window. */
  isRushHour(): boolean {
    return this.demandAt(this.hour) > 0;
  }

  /** The IDs of every observed road segment, in graph-edge order. */
  listSegmentIds(): readonly string[] {
    return this.segments.map((segment) => segment.id);
  }

  /**
   * The speed multiplier a vehicle receives on `segmentId`, in
   * [minSpeedFactor, 1]. Unknown segments — off the road network — are
   * uncongested and return 1.
   */
  speedFactorForSegment(segmentId: string): number {
    const segment = this.segmentIndex.get(segmentId);
    if (!segment) {
      return 1;
    }
    return this.speedFactorOf(segment);
  }

  /**
   * The congestion snapshot of `segmentId`, or null when the id is not an
   * observed segment.
   */
  segmentState(segmentId: string): SegmentCongestionState | null {
    const segment = this.segmentIndex.get(segmentId);
    if (!segment) {
      return null;
    }
    return this.snapshotOf(segment);
  }

  /** The citywide traffic summary for the current hour and recorded load. */
  getCityTraffic(): CityTrafficState {
    let occupiedSegmentCount = 0;
    let totalVehicleLoad = 0;
    let congestionSum = 0;
    let maxCongestion = 0;
    let busiestSegmentId: string | null = null;

    for (const segment of this.segments) {
      const state = this.snapshotOf(segment);
      const load = this.vehicleLoadOf(segment.id);
      if (load > 0) {
        occupiedSegmentCount += 1;
      }
      totalVehicleLoad += load;
      congestionSum += state.congestion;
      if (state.congestion > maxCongestion) {
        maxCongestion = state.congestion;
        busiestSegmentId = segment.id;
      }
    }

    return {
      hourOfDay: this.hour,
      isRushHour: this.isRushHour(),
      segmentCount: this.segments.length,
      occupiedSegmentCount,
      totalVehicleLoad,
      averageCongestion:
        this.segments.length > 0 ? congestionSum / this.segments.length : 0,
      maxCongestion,
      busiestSegmentId,
    };
  }

  /** The real vehicle load recorded for `segmentId`; 0 when unrecorded. */
  private vehicleLoadOf(segmentId: string): number {
    return this.lastLoad.get(segmentId) ?? 0;
  }

  /** The virtual demand load the current hour's rush windows add. */
  private demandAt(hour: number): number {
    let demand = 0;
    for (const window of this.rushWindows) {
      if (isInWindow(hour, window)) {
        demand += window.intensity;
      }
    }
    return demand;
  }

  /** Total effective vehicles on the segment: real load plus rush demand. */
  private totalLoadOf(segment: Segment): number {
    return this.vehicleLoadOf(segment.id) + this.demandAt(this.hour);
  }

  /**
   * Vehicles per world unit on the segment. Degenerate zero-length
   * segments carry no density so the metric stays finite and comparable.
   */
  private densityOf(segment: Segment): number {
    if (segment.length <= 0) {
      return 0;
    }
    return this.totalLoadOf(segment) / segment.length;
  }

  /**
   * Congestion in [0, 1): a saturating curve of density, monotone rising
   * toward — but never reaching — 1, so density alone decides congestion
   * and no pile-up can ever stop traffic completely.
   */
  private congestionOf(segment: Segment): number {
    const density = this.densityOf(segment);
    return density / (density + this.saturationDensity);
  }

  /** Linear interpolation from free-flow 1 down to the minimum floor. */
  private speedFactorOf(segment: Segment): number {
    const congestion = this.congestionOf(segment);
    return this.minSpeedFactor + (1 - this.minSpeedFactor) * (1 - congestion);
  }

  private snapshotOf(segment: Segment): SegmentCongestionState {
    const demandLoad = this.demandAt(this.hour);
    return {
      segmentId: segment.id,
      fromNodeId: segment.fromNodeId,
      toNodeId: segment.toNodeId,
      length: segment.length,
      vehicleLoad: this.vehicleLoadOf(segment.id),
      demandLoad,
      density: this.densityOf(segment),
      congestion: this.congestionOf(segment),
      speedFactor: this.speedFactorOf(segment),
    };
  }
}
