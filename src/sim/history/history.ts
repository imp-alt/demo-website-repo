import type { ActivityId } from "../decision/types.js";
import type { ActivityRecord } from "./types.js";

/**
 * Default per-citizen log cap: 50 entries. The cap is what keeps memory
 * bounded — a citizen that never stops acting still occupies at most this
 * many records, and the oldest ones are evicted as new ones arrive.
 */
export const DEFAULT_MAX_ENTRIES_PER_CITIZEN = 50;

/**
 * Keeps a bounded, per-citizen log of recent activities.
 *
 * History lives entirely in this tracker: Citizen entities are never
 * mutated, and records are read back read-only. Each citizen's log is
 * capped (see `DEFAULT_MAX_ENTRIES_PER_CITIZEN`); once the cap is
 * exceeded the oldest record is evicted, so memory stays bounded no
 * matter how long the simulation runs. Times are simulation seconds
 * supplied by the caller and are recorded verbatim.
 */
export class ActivityHistoryTracker {
  private readonly logs = new Map<string, ActivityRecord[]>();
  private readonly maxEntriesPerCitizen: number;

  constructor(maxEntriesPerCitizen: number = DEFAULT_MAX_ENTRIES_PER_CITIZEN) {
    if (!Number.isInteger(maxEntriesPerCitizen) || maxEntriesPerCitizen < 1) {
      throw new RangeError(
        "maxEntriesPerCitizen must be a positive integer to bound memory"
      );
    }
    this.maxEntriesPerCitizen = maxEntriesPerCitizen;
  }

  /**
   * Records one activity for `citizenId` and evicts the oldest record
   * when the log exceeds the cap. Returns the record that was stored.
   */
  record(
    citizenId: string,
    activityId: ActivityId,
    time: number,
    buildingId: string | null = null
  ): ActivityRecord {
    const record: ActivityRecord = { citizenId, activityId, time, buildingId };
    let log = this.logs.get(citizenId);
    if (!log) {
      log = [];
      this.logs.set(citizenId, log);
    }
    log.push(record);
    while (log.length > this.maxEntriesPerCitizen) {
      log.shift();
    }
    return record;
  }

  /**
   * The most recent records for `citizenId`, newest first, at most
   * `limit` of them (the whole log when `limit` is omitted or larger
   * than the log). An unknown citizen has an empty log.
   */
  recent(citizenId: string, limit?: number): readonly ActivityRecord[] {
    const log = this.logs.get(citizenId);
    if (!log) {
      return [];
    }
    const count =
      limit === undefined
        ? log.length
        : Math.max(0, Math.min(limit, log.length));
    const result: ActivityRecord[] = [];
    for (let i = log.length - 1; i >= log.length - count; i--) {
      result.push(log[i]);
    }
    return result;
  }

  /** True when `citizenId` has at least one recorded activity. */
  hasHistory(citizenId: string): boolean {
    return (this.logs.get(citizenId)?.length ?? 0) > 0;
  }

  /** How many records `citizenId` currently keeps (0 when unknown). */
  historySize(citizenId: string): number {
    return this.logs.get(citizenId)?.length ?? 0;
  }
}
