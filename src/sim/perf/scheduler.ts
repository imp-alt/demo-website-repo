/**
 * FNV-1a-style 32-bit hash over a string, the same scheme the decision
 * layer uses for seeded jitter: deterministic across runs and platforms.
 */
function hashText(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export interface CadenceSchedulerOptions {
  /** Mixed into every phase hash so two schedulers can run desynchronised schedules for the same ids. */
  readonly salt?: string;
}

/**
 * Deterministic cadence scheduler for staggered, multi-frequency updates.
 *
 * Each (entity, system) pair gets a phase in `[0, interval)` derived from a
 * hash of (salt, system, entityId); the pair is due on ticks where
 * `(tick − phase) % interval === 0`. Entities therefore fire exactly once
 * per interval window — staggering spreads decisions across ticks instead
 * of processing the whole population at once — while systems keep their own
 * intervals for multi-frequency update bands (movement every tick, needs
 * every few ticks, decisions less often). With every interval at 1 the
 * scheduler degrades to a full-cadence pass over all entities, so adopting
 * it without retuning preserves behaviour.
 *
 * Determinism: phases are pure functions of their inputs, and batches emit
 * registered entities in registration order, so identical configuration
 * and registration sequence always produce identical schedules.
 */
export class CadenceScheduler {
  private readonly salt: string;
  private readonly intervals = new Map<string, number>();
  private readonly order: string[] = [];
  private readonly known = new Set<string>();

  constructor(options: CadenceSchedulerOptions = {}) {
    this.salt = options.salt ?? "";
  }

  /**
   * Declares (or redeclares) a system's firing interval in ticks. Interval
   * 1 means every tick; larger values spread the system's entities across
   * consecutive ticks. Redeclaring a name replaces its interval.
   */
  defineSystem(name: string, intervalTicks: number): void {
    if (name.length === 0) {
      throw new Error("system name must not be empty");
    }
    if (!Number.isInteger(intervalTicks) || intervalTicks < 1) {
      throw new RangeError(
        `interval for "${name}" must be a positive integer, got ${intervalTicks}`
      );
    }
    this.intervals.set(name, intervalTicks);
  }

  /** Tracks an entity for every system; registering twice is a no-op. */
  register(entityId: string): void {
    if (this.known.has(entityId)) {
      return;
    }
    this.known.add(entityId);
    this.order.push(entityId);
  }

  /** Stops tracking an entity; returns false when it was not registered. */
  remove(entityId: string): boolean {
    if (!this.known.has(entityId)) {
      return false;
    }
    this.known.delete(entityId);
    const index = this.order.indexOf(entityId);
    if (index >= 0) {
      this.order.splice(index, 1);
    }
    return true;
  }

  /** True when `entityId` is tracked. */
  has(entityId: string): boolean {
    return this.known.has(entityId);
  }

  /**
   * True when `entityId` fires `system` on `tick`. Unknown systems are a
   * configuration error and throw; unregistered entities simply never run.
   */
  shouldRun(entityId: string, system: string, tick: number): boolean {
    const interval = this.intervals.get(system);
    if (interval === undefined) {
      throw new Error(`unknown system "${system}"`);
    }
    if (!Number.isInteger(tick) || tick < 0) {
      throw new RangeError(`tick must be a non-negative integer, got ${tick}`);
    }
    if (!this.known.has(entityId)) {
      return false;
    }
    const phase = hashText(`${this.salt}|${system}|${entityId}`) % interval;
    return (tick - phase) % interval === 0;
  }

  /**
   * The entities due to run `system` on `tick`, in registration order.
   * This is the batch a caller processes for the tick: one pass instead of
   * a full-population sweep whenever an interval exceeds 1.
   */
  dueEntities(system: string, tick: number): readonly string[] {
    const interval = this.intervals.get(system);
    if (interval === undefined) {
      throw new Error(`unknown system "${system}"`);
    }
    if (!Number.isInteger(tick) || tick < 0) {
      throw new RangeError(`tick must be a non-negative integer, got ${tick}`);
    }
    const due: string[] = [];
    for (const entityId of this.order) {
      if (this.shouldRun(entityId, system, tick)) {
        due.push(entityId);
      }
    }
    return due;
  }
}
