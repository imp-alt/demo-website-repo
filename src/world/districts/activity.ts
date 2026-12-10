import { DISTRICT_KINDS, getProfile } from "./profiles.js";
import type { DistrictKind, DistrictScheduleEntry } from "./types.js";

/** Folds any hour into [0, 24), so 24, -1 and 25.5 all resolve to a band. */
export function normalizeHour(hour: number): number {
  if (!Number.isFinite(hour)) {
    throw new Error(`District activity requires a finite hour, got ${hour}`);
  }
  return ((hour % 24) + 24) % 24;
}

/** The schedule band of `kind` active at `hour`; never null for a valid profile. */
export function entryAtHour(
  kind: DistrictKind,
  hour: number
): DistrictScheduleEntry | null {
  const h = normalizeHour(hour);
  return (
    getProfile(kind).schedule.find(
      (entry) => h >= entry.startHour && h < entry.endHour
    ) ?? null
  );
}

/** True when `kind`'s buildings accept visitors at `hour`. */
export function isOpenAt(kind: DistrictKind, hour: number): boolean {
  const entry = entryAtHour(kind, hour);
  return entry !== null && entry.open;
}

/** Street-activity level of `kind` at `hour`, 0 (quiet) to 1 (peak). */
export function activityLevelAt(kind: DistrictKind, hour: number): number {
  const entry = entryAtHour(kind, hour);
  return entry?.level ?? 0;
}

/** What the district is doing at `hour`: band label, or "unscheduled". */
export function activityLabelAt(kind: DistrictKind, hour: number): string {
  return entryAtHour(kind, hour)?.activity ?? "unscheduled";
}

/** One kind's state at one instant; the read shape used by inspection. */
export interface DistrictActivityState {
  readonly kind: DistrictKind;
  /** Band label active at the queried hour. */
  readonly activity: string;
  /** Street-activity level, 0 to 1. */
  readonly level: number;
  /** Whether visiting venues operate at the queried hour. */
  readonly open: boolean;
}

/** Per-kind snapshot of every district kind at one hour of the day. */
export function activitiesAtHour(
  hour: number
): readonly DistrictActivityState[] {
  return DISTRICT_KINDS.map((kind) => ({
    kind,
    activity: activityLabelAt(kind, hour),
    level: activityLevelAt(kind, hour),
    open: isOpenAt(kind, hour),
  }));
}

/** Ids among `candidates` whose district kind is closed at `hour`. */
export function closedCandidateIds(
  candidates: readonly {
    readonly id: string;
    readonly districtKind: DistrictKind;
  }[],
  hour: number
): readonly string[] {
  const h = normalizeHour(hour);
  return candidates
    .filter((candidate) => !isOpenAt(candidate.districtKind, h))
    .map((candidate) => candidate.id);
}
