/**
 * FNV-1a-style 32-bit hash over a string, the same scheme the sim perf
 * scheduler uses: deterministic across runs and platforms.
 */
function hashText(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** A distance band index: 0 near, 1 mid, 2 far. */
export type DetailBand = 0 | 1 | 2;

/** Band layout and per-band update intervals, in world units and ticks. */
export interface AdaptiveDetailOptions {
  /** Distances up to this value belong to band 0 (default 50). */
  readonly nearMaxDistance?: number;
  /** Distances up to this value belong to band 1; beyond it, band 2 (default 150). */
  readonly midMaxDistance?: number;
  /** Update interval in ticks per band; defaults to [1, 2, 4]. */
  readonly intervals?: readonly [number, number, number];
  /** Mixed into phase hashes so two policies desynchronise their staggers. */
  readonly salt?: string;
}

const DEFAULT_NEAR_MAX = 50;
const DEFAULT_MID_MAX = 150;
const DEFAULT_INTERVALS: readonly [number, number, number] = [1, 2, 4];

/**
 * Distance-banded adaptive update policy for simulation entities.
 *
 * Entities closer to the focus point (the camera) update every tick;
 * progressively more distant entities update less often, at per-band tick
 * intervals. Default bands align with the geometry conventions' LOD
 * thresholds (50 / 150 units) so simulation cadence and render detail
 * share one distance vocabulary. Which band an entity is in comes entirely
 * from distances the caller feeds via {@link setDistances}; nothing here
 * knows what the focus point is.
 *
 * Determinism: an entity's phase is a pure hash of (salt, band, entityId),
 * so it is due on ticks where `(tick − phase) % interval === 0`. Identical
 * configs and distance feeds always produce identical due sequences, and
 * staggering spreads reduced-frequency entities across consecutive ticks
 * instead of firing whole bands at once.
 *
 * The policy decides only *when* an entity is due; applying accumulated
 * skipped time is the consumer's job, so a reduced-frequency entity is
 * never silently frozen.
 */
export class AdaptiveUpdatePolicy {
  private readonly nearMax: number;
  private readonly midMax: number;
  private readonly intervals: readonly [number, number, number];
  private readonly salt: string;
  private readonly distances = new Map<string, number>();
  private order: string[] = [];

  constructor(options: AdaptiveDetailOptions = {}) {
    const nearMax = options.nearMaxDistance ?? DEFAULT_NEAR_MAX;
    const midMax = options.midMaxDistance ?? DEFAULT_MID_MAX;
    const intervals = options.intervals ?? DEFAULT_INTERVALS;
    if (!(nearMax > 0)) {
      throw new RangeError("nearMaxDistance must be positive");
    }
    if (!(midMax > nearMax)) {
      throw new RangeError("midMaxDistance must exceed nearMaxDistance");
    }
    for (const interval of intervals) {
      if (!Number.isInteger(interval) || interval < 1) {
        throw new RangeError(
          `band intervals must be positive integers, got ${interval}`
        );
      }
    }
    this.nearMax = nearMax;
    this.midMax = midMax;
    this.intervals = intervals;
    this.salt = options.salt ?? "";
  }

  /** Tick interval applied to entities currently in `band`. */
  intervalOf(band: DetailBand): number {
    return this.intervals[band];
  }

  /**
   * Replaces the tracked distance set: entities present with a numeric
   * distance are registered (first-seen order preserved), entities absent
   * are dropped. A negative distance clamps to zero — the near band.
   */
  setDistances(distances: ReadonlyMap<string, number>): void {
    const nextOrder: string[] = [];
    this.distances.clear();
    for (const [entityId, distance] of distances) {
      if (!Number.isFinite(distance)) {
        continue;
      }
      this.distances.set(entityId, Math.max(0, distance));
      nextOrder.push(entityId);
    }
    this.order = nextOrder;
  }

  /** True when `entityId` has a distance on file. */
  has(entityId: string): boolean {
    return this.distances.has(entityId);
  }

  /** The band `entityId` falls in, or null when it has no distance. */
  bandOf(entityId: string): DetailBand | null {
    const distance = this.distances.get(entityId);
    if (distance === undefined) {
      return null;
    }
    if (distance <= this.nearMax) {
      return 0;
    }
    if (distance <= this.midMax) {
      return 1;
    }
    return 2;
  }

  /** The tick interval `entityId` updates at; 1 when unknown. */
  cadenceOf(entityId: string): number {
    const band = this.bandOf(entityId);
    return band === null ? 1 : this.intervals[band];
  }

  /**
   * True when `entityId` runs its update on `tick`. An entity with no
   * distance on file runs every tick: without a measurement the policy
   * refuses to defer anything.
   */
  shouldRun(entityId: string, tick: number): boolean {
    const band = this.bandOf(entityId);
    if (band === null) {
      return true;
    }
    if (!Number.isInteger(tick) || tick < 0) {
      throw new RangeError(`tick must be a non-negative integer, got ${tick}`);
    }
    const interval = this.intervals[band];
    const phase = hashText(`${this.salt}|${band}|${entityId}`) % interval;
    return (tick - phase) % interval === 0;
  }

  /** The entities due to update on `tick`, in distance-feed order. */
  dueEntities(tick: number): readonly string[] {
    const due: string[] = [];
    for (const entityId of this.order) {
      if (this.shouldRun(entityId, tick)) {
        due.push(entityId);
      }
    }
    return due;
  }
}
