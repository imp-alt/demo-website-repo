import type { Position } from "../../core/types/index.js";

/** Deterministic key order: code-unit comparison, independent of locale. */
function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Uniform spatial hash grid over the XZ plane for neighbourhood queries.
 *
 * Cells are square with side `cellSize`; the grid partitions XZ only
 * because the simulated world is effectively planar — Y carries height,
 * not neighbourhood structure. Emission order is deterministic: query
 * results come back sorted by entity key and `nearest` resolves equidistant
 * candidates by key, so the same inputs always emit the same ids in the
 * same order regardless of insertion history.
 *
 * Invariant: one key lives in exactly one cell. Inserting a key that is
 * already present relocates it; `move` refuses unknown keys so sync bugs
 * surface at the call site instead of silently duplicating an entry.
 */
export class SpatialGrid {
  private readonly cells = new Map<string, Set<string>>();
  private readonly locations = new Map<string, { x: number; z: number }>();
  private readonly cellSize: number;

  constructor(cellSize: number) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError(
        `cell size must be a positive finite number, got ${cellSize}`
      );
    }
    this.cellSize = cellSize;
  }

  /** Adds `key` at `position`, relocating it when the key is already tracked. */
  insert(key: string, position: Position): void {
    if (!Number.isFinite(position.x) || !Number.isFinite(position.z)) {
      throw new RangeError(`position for "${key}" must be finite`);
    }
    if (this.locations.has(key)) {
      this.remove(key);
      // Fall through: insertion proceeds exactly like a fresh key.
    }
    this.locations.set(key, { x: position.x, z: position.z });
    const bucket = this.cellBucket(
      Math.floor(position.x / this.cellSize),
      Math.floor(position.z / this.cellSize)
    );
    bucket.add(key);
  }

  /** Relocates a tracked key; unknown keys are refused. */
  move(key: string, position: Position): void {
    if (!this.locations.has(key)) {
      throw new Error(`spatial grid does not track "${key}"`);
    }
    this.insert(key, position);
  }

  /** Drops `key`; returns false when it was not tracked. */
  remove(key: string): boolean {
    const spot = this.locations.get(key);
    if (spot === undefined) {
      return false;
    }
    const cx = Math.floor(spot.x / this.cellSize);
    const cz = Math.floor(spot.z / this.cellSize);
    const bucketKey = `${cx}:${cz}`;
    const bucket = this.cells.get(bucketKey);
    if (bucket !== undefined) {
      bucket.delete(key);
      if (bucket.size === 0) {
        this.cells.delete(bucketKey);
      }
    }
    this.locations.delete(key);
    return true;
  }

  /** True when `key` is currently tracked. */
  has(key: string): boolean {
    return this.locations.has(key);
  }

  /** Number of tracked keys. */
  get size(): number {
    return this.locations.size;
  }

  /** Empties the grid, keeping the cell size. */
  clear(): void {
    this.cells.clear();
    this.locations.clear();
  }

  /**
   * Keys whose stored position lies within `radius` of `center` (boundary
   * inclusive), sorted by key. The scan covers every cell overlapping the
   * query disk's bounding box, then filters by true distance.
   */
  queryRadius(center: Position, radius: number): string[] {
    if (!Number.isFinite(radius) || radius < 0) {
      throw new RangeError(
        `query radius must be finite and >= 0, got ${radius}`
      );
    }
    const radiusSq = radius * radius;
    const minCx = Math.floor((center.x - radius) / this.cellSize);
    const maxCx = Math.floor((center.x + radius) / this.cellSize);
    const minCz = Math.floor((center.z - radius) / this.cellSize);
    const maxCz = Math.floor((center.z + radius) / this.cellSize);
    const found: string[] = [];
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.cells.get(`${cx}:${cz}`);
        if (bucket === undefined) {
          continue;
        }
        for (const key of bucket) {
          const spot = this.locations.get(key);
          if (spot === undefined) {
            continue;
          }
          const dx = spot.x - center.x;
          const dz = spot.z - center.z;
          if (dx * dx + dz * dz <= radiusSq) {
            found.push(key);
          }
        }
      }
    }
    found.sort(compareKeys);
    return found;
  }

  /**
   * Key of the closest tracked position to `center`, or null when empty.
   * Equidistant candidates resolve to the smallest key. The search grows
   * the query disk until it yields a hit: the first non-empty result is
   * exact because `queryRadius` enumerates every key within the disk and no
   * key outside a fully covered disk can beat its closest hit.
   */
  nearest(center: Position): string | null {
    if (this.locations.size === 0) {
      return null;
    }
    let step = this.cellSize;
    for (;;) {
      const hits = this.queryRadius(center, step);
      if (hits.length > 0) {
        let best = hits[0];
        let bestDistSq = Infinity;
        for (const key of hits) {
          const spot = this.locations.get(key)!;
          const dx = spot.x - center.x;
          const dz = spot.z - center.z;
          const distSq = dx * dx + dz * dz;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            best = key;
          }
        }
        return best;
      }
      step *= 2;
    }
  }

  private cellBucket(cx: number, cz: number): Set<string> {
    const bucketKey = `${cx}:${cz}`;
    let bucket = this.cells.get(bucketKey);
    if (bucket === undefined) {
      bucket = new Set<string>();
      this.cells.set(bucketKey, bucket);
    }
    return bucket;
  }
}
