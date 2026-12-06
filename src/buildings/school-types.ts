import type { Building } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";

/**
 * A school time slot: a time-of-day range mapped to an activity label.
 *
 * The shape mirrors the `ScheduleEntry` contract in `src/inspect/types.ts`
 * so a schedule can be exposed through the inspection API without
 * translation. The shape is defined here rather than imported because
 * buildings must not depend on `src/inspect`; the inspect module reads
 * building data, never the other way around.
 *
 * This module carries the schedule only. Tick-driven school-day behavior
 * (bells, class occupancy, student logic) belongs to a later milestone.
 */
export interface SchoolSchedule {
  /** Start of the time range (hour, 0–23). */
  readonly startHour: number;
  /** End of the time range (hour, 1–24, exclusive). */
  readonly endHour: number;
  /** Activity label for this time slot. */
  readonly activity: string;
}

/**
 * A civic school entity extending the base Building interface.
 *
 * Adds the school schedule, a seed for procedural variation, physical
 * dimensions used by the mesh generator, and S4 entry/exit descriptors
 * for the south (entry) and north (exit) faces.
 */
export interface School extends Building {
  /** The school's timetable; data only until the school-day milestone. */
  readonly schedule: readonly SchoolSchedule[];
  /** Seed for procedural mesh variation. */
  readonly seed: number;
  readonly dimensions: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  };
  readonly entry: BuildingEntryPoint;
  readonly exit: BuildingEntryPoint;
}
