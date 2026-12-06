/**
 * Virtual occupancy state for one citizen inside one building.
 *
 * Occupancy is virtual: the citizen is tracked as being inside the building
 * between `entryTime` and `exitTime`, with no interior modeling. Times are
 * simulation seconds supplied by the caller (the tick loop accumulates
 * them); the tracker records whatever time base it is given, so one
 * consistent time source must feed both record and query.
 *
 * `exitTime` is null while the citizen is still inside and is set to the
 * exit time when the citizen leaves.
 */
export interface OccupancyRecord {
  /** Stable id of the citizen that entered. */
  readonly citizenId: string;

  /** Stable id of the building the citizen entered. */
  readonly buildingId: string;

  /** Simulation time at which the citizen entered. */
  readonly entryTime: number;

  /** Simulation time at which the citizen exited, or null while inside. */
  exitTime: number | null;
}
