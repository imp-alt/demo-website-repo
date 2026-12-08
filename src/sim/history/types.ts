import type { ActivityId } from "../decision/types.js";

/**
 * One recorded activity in a citizen's recent-activity history.
 *
 * Times are simulation seconds supplied by the caller (the tick loop
 * accumulates them); the tracker records whatever time base it is given,
 * so one consistent time source must feed both record and query.
 */
export interface ActivityRecord {
  /** Stable id of the citizen that performed the activity. */
  readonly citizenId: string;

  /** The activity the citizen performed. */
  readonly activityId: ActivityId;

  /** Building the activity happened in, or null when locationless. */
  readonly buildingId: string | null;

  /** Simulation time at which the activity was recorded. */
  readonly time: number;
}
