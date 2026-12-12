import type {
  EconomicEvent,
  IncomeCause,
  IncomePaidEvent,
  PurchaseCause,
  PurchaseCompletedEvent,
  TradeCause,
  TradeCompletedEvent,
} from "./types.js";

/**
 * Default bound on the recorded event log: 500 events. The cap is what
 * keeps memory bounded — a city that never stops transacting still
 * occupies at most this many records, and the oldest ones are evicted
 * as new ones arrive.
 */
export const DEFAULT_MAX_ECONOMIC_EVENTS = 500;

/**
 * Records economic transactions as typed, inspectable events with a
 * bounded in-memory log.
 *
 * Every recorded event carries its cause context — who was involved and
 * what moved — so a human can inspect afterwards why a transaction
 * occurred. Records are immutable snapshots: each stored event is
 * frozen, so a reader can never alter the log, and the read APIs hand
 * back detached arrays whose mutation cannot reach the recorded
 * history. Recording order is preserved; reads return newest first.
 *
 * Invariants: the log never exceeds the cap — once the cap is exceeded
 * the oldest record is evicted, so memory stays bounded no matter how
 * long the simulation runs.
 */
export class EconomicEventRecorder {
  private readonly events: EconomicEvent[] = [];
  private readonly maxEvents: number;

  constructor(maxEvents: number = DEFAULT_MAX_ECONOMIC_EVENTS) {
    if (!Number.isInteger(maxEvents) || maxEvents < 1) {
      throw new RangeError(
        "maxEvents must be a positive integer to bound memory"
      );
    }
    this.maxEvents = maxEvents;
  }

  /**
   * Records one completed retail purchase with its cause context and
   * evicts the oldest record when the log exceeds the cap. Returns the
   * record that was stored.
   */
  recordPurchase(cause: PurchaseCause): PurchaseCompletedEvent {
    return this.store({ type: "purchase-completed", ...cause });
  }

  /**
   * Records one completed income payment with its cause context and
   * evicts the oldest record when the log exceeds the cap. Returns the
   * record that was stored.
   */
  recordIncome(cause: IncomeCause): IncomePaidEvent {
    return this.store({ type: "income-paid", ...cause });
  }

  /**
   * Records one completed inter-settlement trade sale with its cause
   * context and evicts the oldest record when the log exceeds the cap.
   * Returns the record that was stored.
   */
  recordTrade(cause: TradeCause): TradeCompletedEvent {
    return this.store({ type: "trade-completed", ...cause });
  }

  /**
   * The most recent recorded events, newest first, at most `limit` of
   * them (the whole log when `limit` is omitted or larger than the
   * log). Filter further by `type` at the call site when only one
   * transaction kind is of interest.
   */
  recent(limit?: number): readonly EconomicEvent[] {
    return this.select(() => true, limit);
  }

  /**
   * The most recent events involving `citizenId` — as the payer of a
   * purchase or the receiver of an income payment — newest first, at
   * most `limit` of them. A citizen with no recorded transactions reads
   * as an empty list.
   */
  ofCitizen(citizenId: string, limit?: number): readonly EconomicEvent[] {
    return this.select(
      (event) => "citizenId" in event && event.citizenId === citizenId,
      limit
    );
  }

  /** How many events the log currently holds (never more than the cap). */
  count(): number {
    return this.events.length;
  }

  /**
   * Appends a frozen copy of `event` and evicts the oldest records past
   * the cap. Returns the stored record itself.
   */
  private store<T extends EconomicEvent>(event: T): T {
    const stored = Object.freeze({ ...event }) as T;
    this.events.push(stored);
    while (this.events.length > this.maxEvents) {
      this.events.shift();
    }
    return stored;
  }

  /** Detached newest-first array of the stored events matching `matches`. */
  private select(
    matches: (event: EconomicEvent) => boolean,
    limit?: number
  ): EconomicEvent[] {
    const result: EconomicEvent[] = [];
    for (let i = this.events.length - 1; i >= 0; i--) {
      const event = this.events[i];
      if (matches(event)) {
        result.push(event);
      }
    }
    return limit === undefined ? result : result.slice(0, Math.max(0, limit));
  }
}
