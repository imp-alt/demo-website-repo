import type { WasteCollectionSystem } from "../collection/index.js";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * A processing facility's consumption state, as a read-only snapshot.
 *
 * The snapshot is a fresh copy: mutating it never changes the tracked
 * state, and later advances never change an earlier snapshot.
 * `capacity`, `stored`, and `received` are read from the facility
 * buffer the collection module owns; `stored` is never above
 * `capacity` and shrinks as processing consumes it, while `received`
 * stays cumulative across every delivery. `processed` counts every
 * unit consumed so far.
 */
export interface WasteProcessingFacilityState {
  /** The facility's identifier. */
  readonly facilityId: string;
  /** Maximum units the facility buffer can hold. */
  readonly capacity: number;
  /** Waste units currently stored, never above `capacity`. */
  readonly stored: number;
  /** Cumulative units received across every delivery. */
  readonly received: number;
  /** Cumulative units consumed by processing. */
  readonly processed: number;
  /** Waste units consumed per simulated second. */
  readonly rate: number;
}

interface ProcessingFacility {
  readonly facilityId: string;
  readonly rate: number;
  processed: number;
}

/**
 * Waste processing facilities: facilities consume the waste the
 * collection system delivers to them, over simulated time.
 *
 * The module owns the consumption; the caller drives it, and the
 * facility buffer itself lives in the `WasteCollectionSystem` the
 * module is constructed with: processing withdraws from that buffer
 * through its bounded facility withdrawal and never invents or
 * duplicates waste. A facility is registered for processing with a
 * positive rate — whole waste units consumed per simulated second —
 * and the facility must already exist in the collection system.
 * `advance(dtSeconds)` consumes `rate × dtSeconds` units from each
 * registered facility, bounded by the units actually stored; a
 * facility never goes below zero stored and never above its capacity,
 * which the collection system enforces at intake. Overflow keeps its
 * consequence: a full facility refuses unloads and the excess stays
 * visible aboard the truck until processing drains the buffer and
 * frees capacity again.
 *
 * Invalid inputs — an empty or unknown facility id, a non-positive or
 * non-finite rate, a negative or non-finite duration — are refused
 * without changing any state.
 */
export class WasteProcessingSystem {
  private readonly collection: WasteCollectionSystem;
  private readonly facilities = new Map<string, ProcessingFacility>();

  constructor(collection: WasteCollectionSystem) {
    this.collection = collection;
  }

  /**
   * Registers the processing facility identified by `facilityId` for
   * consumption at `rate` whole units per simulated second. The
   * facility must already be registered in the collection system. A
   * facility id keeps the accounting it was first registered with:
   * re-registering an existing facility changes nothing. Every invalid
   * argument is refused without changing any state.
   */
  registerFacility(facilityId: string, rate: number): void {
    if (!isNonEmptyString(facilityId)) {
      return;
    }
    if (!isFiniteNumber(rate) || rate <= 0) {
      return;
    }
    if (!this.collection.processingOf(facilityId)) {
      return;
    }
    if (this.facilities.has(facilityId)) {
      return;
    }
    this.facilities.set(facilityId, { facilityId, rate, processed: 0 });
  }

  /**
   * Advances every registered facility by `dtSeconds` of simulated
   * time: each consumes `rate × dtSeconds` units from its facility
   * buffer, bounded by the units actually stored. A negative or
   * non-finite duration is refused without changing any state; a zero
   * duration consumes nothing.
   */
  advance(dtSeconds: number): void {
    if (!isFiniteNumber(dtSeconds) || dtSeconds < 0) {
      return;
    }
    for (const facility of this.facilities.values()) {
      const wanted = facility.rate * dtSeconds;
      if (wanted <= 0) {
        continue;
      }
      const removed = this.collection.withdrawFromFacility(
        facility.facilityId,
        wanted
      );
      if (removed !== null && removed > 0) {
        facility.processed += removed;
      }
    }
  }

  /**
   * A read-only snapshot of the processing facility identified by
   * `facilityId`, or null when the facility is not registered for
   * processing or the collection system holds no facility with that
   * id.
   */
  processingOf(facilityId: string): WasteProcessingFacilityState | null {
    const facility = this.facilities.get(facilityId);
    const buffer = this.collection.processingOf(facilityId);
    if (!facility || !buffer) {
      return null;
    }
    return {
      facilityId,
      capacity: buffer.capacity,
      stored: buffer.stored,
      received: buffer.received,
      processed: facility.processed,
      rate: facility.rate,
    };
  }

  /**
   * The IDs of every facility registered for processing, in first-seen
   * order.
   */
  listFacilityIds(): readonly string[] {
    return [...this.facilities.keys()];
  }
}
