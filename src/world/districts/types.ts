/**
 * The neighbourhood kinds a city is partitioned into. Each kind carries its
 * own activity schedule (`profiles.ts`), so districts of different kinds are
 * recognisably different through the day.
 */
export type DistrictKind =
  "residential" | "commercial" | "industrial" | "park" | "public";

/**
 * One band of a district's daily schedule: what happens in the district
 * between `startHour` (inclusive) and `endHour` (exclusive). Bands tile the
 * whole day without gaps or overlaps; `level` is the street-activity level,
 * 0 for a deserted district to 1 at its busiest moment, and `open` says
 * whether visiting venues operate during the band.
 */
export interface DistrictScheduleEntry {
  readonly startHour: number;
  readonly endHour: number;
  /** Human-readable label of what happens during the band. */
  readonly activity: string;
  /** Street-activity level, 0 (quiet) to 1 (peak); constant within the band. */
  readonly level: number;
  /** True when visitors can use the district's buildings during the band. */
  readonly open: boolean;
}

/** A district kind's full-day schedule and identity. */
export interface DistrictProfile {
  readonly kind: DistrictKind;
  /** Human-readable name pattern used in reasons and inspection output. */
  readonly label: string;
  /** Schedule bands tiling [0, 24); see `DistrictScheduleEntry`. */
  readonly schedule: readonly DistrictScheduleEntry[];
}
