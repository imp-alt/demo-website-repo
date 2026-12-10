import type { DistrictKind, DistrictProfile } from "./types.js";

/** Every district kind a world definition may declare, in canonical order. */
export const DISTRICT_KINDS: readonly DistrictKind[] = [
  "residential",
  "commercial",
  "industrial",
  "park",
  "public",
];

/**
 * Built-in daily schedules, one per kind. The bands deliberately diverge:
 * commercial trade shuts overnight while residential homes stay open and
 * industrial shifts run through the small hours; parks and civic counters
 * only operate during their day windows. Exact numbers are art direction,
 * not tuning knobs — the invariant each profile must keep is that its bands
 * tile [0, 24) without gaps or overlaps (`validateProfile`).
 */
const RESIDENTIAL: DistrictProfile = {
  kind: "residential",
  label: "residential neighbourhood",
  schedule: [
    {
      startHour: 0,
      endHour: 7,
      activity: "sleeping streets",
      level: 0.1,
      open: true,
    },
    {
      startHour: 7,
      endHour: 9,
      activity: "morning routines",
      level: 0.5,
      open: true,
    },
    {
      startHour: 9,
      endHour: 17,
      activity: "quiet daytime",
      level: 0.3,
      open: true,
    },
    {
      startHour: 17,
      endHour: 23,
      activity: "evening life",
      level: 0.8,
      open: true,
    },
    {
      startHour: 23,
      endHour: 24,
      activity: "late night",
      level: 0.2,
      open: true,
    },
  ],
};

const COMMERCIAL: DistrictProfile = {
  kind: "commercial",
  label: "commercial district",
  schedule: [
    {
      startHour: 0,
      endHour: 7,
      activity: "shutters down",
      level: 0.05,
      open: false,
    },
    {
      startHour: 7,
      endHour: 8,
      activity: "opening up",
      level: 0.4,
      open: true,
    },
    {
      startHour: 8,
      endHour: 12,
      activity: "morning trade",
      level: 0.8,
      open: true,
    },
    {
      startHour: 12,
      endHour: 14,
      activity: "midday rush",
      level: 1,
      open: true,
    },
    {
      startHour: 14,
      endHour: 18,
      activity: "afternoon trade",
      level: 0.8,
      open: true,
    },
    {
      startHour: 18,
      endHour: 22,
      activity: "evening dining",
      level: 0.6,
      open: true,
    },
    {
      startHour: 22,
      endHour: 24,
      activity: "closing time",
      level: 0.2,
      open: false,
    },
  ],
};

const INDUSTRIAL: DistrictProfile = {
  kind: "industrial",
  label: "industrial district",
  schedule: [
    {
      startHour: 0,
      endHour: 4,
      activity: "night shift",
      level: 0.7,
      open: true,
    },
    {
      startHour: 4,
      endHour: 6,
      activity: "shift change",
      level: 0.2,
      open: false,
    },
    { startHour: 6, endHour: 14, activity: "day shift", level: 1, open: true },
    {
      startHour: 14,
      endHour: 16,
      activity: "logistics window",
      level: 0.6,
      open: true,
    },
    {
      startHour: 16,
      endHour: 22,
      activity: "maintenance",
      level: 0.3,
      open: false,
    },
    {
      startHour: 22,
      endHour: 24,
      activity: "crew change",
      level: 0.2,
      open: false,
    },
  ],
};

const PARK: DistrictProfile = {
  kind: "park",
  label: "park district",
  schedule: [
    {
      startHour: 0,
      endHour: 6,
      activity: "gates locked",
      level: 0,
      open: false,
    },
    {
      startHour: 6,
      endHour: 9,
      activity: "morning walkers",
      level: 0.5,
      open: true,
    },
    {
      startHour: 9,
      endHour: 12,
      activity: "playgroups",
      level: 0.7,
      open: true,
    },
    {
      startHour: 12,
      endHour: 17,
      activity: "picnics and games",
      level: 1,
      open: true,
    },
    {
      startHour: 17,
      endHour: 21,
      activity: "evening strolls",
      level: 0.7,
      open: true,
    },
    {
      startHour: 21,
      endHour: 24,
      activity: "gates locked",
      level: 0.1,
      open: false,
    },
  ],
};

const PUBLIC: DistrictProfile = {
  kind: "public",
  label: "public district",
  schedule: [
    {
      startHour: 0,
      endHour: 7,
      activity: "offices dark",
      level: 0.05,
      open: false,
    },
    {
      startHour: 7,
      endHour: 8,
      activity: "doors opening",
      level: 0.4,
      open: true,
    },
    {
      startHour: 8,
      endHour: 12,
      activity: "counter service",
      level: 1,
      open: true,
    },
    {
      startHour: 12,
      endHour: 13,
      activity: "lunch break",
      level: 0.3,
      open: false,
    },
    {
      startHour: 13,
      endHour: 17,
      activity: "counters and classes",
      level: 0.9,
      open: true,
    },
    {
      startHour: 17,
      endHour: 24,
      activity: "offices dark",
      level: 0.05,
      open: false,
    },
  ],
};

/** The built-in profile for every known kind. */
export const DISTRICT_PROFILES: Readonly<
  Record<DistrictKind, DistrictProfile>
> = {
  residential: RESIDENTIAL,
  commercial: COMMERCIAL,
  industrial: INDUSTRIAL,
  park: PARK,
  public: PUBLIC,
};

/** True when `value` names a known district kind. */
export function isDistrictKind(value: unknown): value is DistrictKind {
  return typeof value === "string" && Object.hasOwn(DISTRICT_PROFILES, value);
}

/** The profile registered for `kind`; throws for an unknown kind. */
export function getProfile(kind: DistrictKind): DistrictProfile {
  const profile = DISTRICT_PROFILES[kind];
  if (profile === undefined) {
    throw new Error(`Unknown district kind: ${String(kind)}`);
  }
  return profile;
}

/**
 * Refuses a malformed schedule before anything consumes it: bands must be
 * half-open `[start, end)` ranges inside [0, 24), in ascending order with no
 * gap and no overlap, so they tile the full day exactly once.
 */
export function validateProfile(profile: DistrictProfile): void {
  let cursor = 0;
  for (const entry of profile.schedule) {
    if (
      !Number.isFinite(entry.startHour) ||
      !Number.isFinite(entry.endHour) ||
      entry.startHour < cursor ||
      entry.endHour <= entry.startHour ||
      entry.endHour > 24
    ) {
      throw new Error(
        `District profile "${profile.kind}" has an out-of-order or invalid schedule band`
      );
    }
    if (entry.startHour > cursor) {
      throw new Error(
        `District profile "${profile.kind}" leaves [${cursor}, ${entry.startHour}) unscheduled`
      );
    }
    if (
      !Number.isFinite(entry.level) ||
      entry.level < 0 ||
      entry.level > 1 ||
      typeof entry.activity !== "string" ||
      entry.activity.length === 0 ||
      typeof entry.open !== "boolean"
    ) {
      throw new Error(
        `District profile "${profile.kind}" has a malformed schedule band`
      );
    }
    cursor = entry.endHour;
  }
  if (cursor !== 24) {
    throw new Error(
      `District profile "${profile.kind}" does not cover the full day`
    );
  }
}
