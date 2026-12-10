/**
 * The stable identity of a road segment shared by every subsystem that
 * tracks congestion on it. A segment is an undirected pair of road-network
 * node endpoints; both directions of travel share one key so a vehicle
 * driving either way registers on the same segment TrafficSystem observes.
 */
export function roadSegmentKey(nodeA: string, nodeB: string): string {
  return nodeA < nodeB ? `${nodeA}|${nodeB}` : `${nodeB}|${nodeA}`;
}

/**
 * One rush-hour window in hours of day [0, 24). Like the work schedule,
 * the window is half-open `[startHour, endHour)` and may wrap across
 * midnight (startHour after endHour). An empty window (start equals end)
 * contains no hours.
 */
export interface RushWindow {
  /** Hour of day when the window opens. */
  readonly startHour: number;
  /** Hour of day when the window closes (exclusive). */
  readonly endHour: number;
  /**
   * Extra virtual vehicles the window adds to every observed segment,
   * standing for the commuters who join the streets during the window.
   * Must be positive and finite.
   */
  readonly intensity: number;
}

/** Construction options for the traffic system; invalid values fall back to defaults. */
export interface TrafficOptions {
  /**
   * Rush-hour windows overlaid on the clock; defaults to the morning and
   * evening commute peaks around the 9–17 work day. An invalid array is
   * replaced by the defaults.
   */
  readonly rushWindows?: readonly RushWindow[];

  /**
   * Density at which a segment reaches half saturation, in vehicles per
   * world unit; must be positive and finite. Congestion rises with density
   * toward, but never reaching, 1. Defaults to 0.2.
   */
  readonly saturationDensity?: number;

  /**
   * The lowest speed factor a fully congested segment applies to a
   * vehicle, in (0, 1], so travel always progresses. Defaults to 0.25.
   */
  readonly minSpeedFactor?: number;
}

/** The default rush-hour windows: the morning and evening commute peaks. */
export const DEFAULT_RUSH_WINDOWS: readonly RushWindow[] = [
  { startHour: 7, endHour: 9, intensity: 2 },
  { startHour: 16, endHour: 18, intensity: 2 },
];

/** The default half-saturation density in vehicles per world unit. */
export const DEFAULT_SATURATION_DENSITY = 0.2;

/** The default minimum speed factor under full congestion. */
export const DEFAULT_MIN_SPEED_FACTOR = 0.25;

/**
 * The congestion state of one road segment, as a read-only snapshot.
 * `demandLoad` is the virtual traffic the current hour's rush windows add
 * on top of the real vehicles occupying the segment.
 */
export interface SegmentCongestionState {
  /** The segment's stable key, from `roadSegmentKey`. */
  readonly segmentId: string;
  /** The two road-network nodes at the segment's ends. */
  readonly fromNodeId: string;
  readonly toNodeId: string;
  /** The segment's length in world units. */
  readonly length: number;
  /** Real vehicles the last recorded load placed on this segment. */
  readonly vehicleLoad: number;
  /** Virtual vehicles the active rush windows add to this segment. */
  readonly demandLoad: number;
  /** Total effective vehicles per world unit on the segment. */
  readonly density: number;
  /** Congestion in [0, 1): rises with density, saturating below 1. */
  readonly congestion: number;
  /** The speed multiplier vehicles receive on this segment, in [min, 1]. */
  readonly speedFactor: number;
}

/** A citywide traffic summary, as a read-only snapshot. */
export interface CityTrafficState {
  /** The hour of day the traffic state was computed for, in [0, 24). */
  readonly hourOfDay: number;
  /** Whether that hour falls inside any configured rush window. */
  readonly isRushHour: boolean;
  /** The total number of observed road segments. */
  readonly segmentCount: number;
  /** How many segments held at least one real vehicle at the last record. */
  readonly occupiedSegmentCount: number;
  /** The sum of real vehicle loads across all segments. */
  readonly totalVehicleLoad: number;
  /** The mean congestion across all segments; 0 when there are none. */
  readonly averageCongestion: number;
  /** The highest congestion any single segment carries. */
  readonly maxCongestion: number;
  /** The most congested segment's key, or null when there are no segments. */
  readonly busiestSegmentId: string | null;
}
