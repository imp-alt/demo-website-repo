import type { Building } from "../core/types/index.js";

/**
 * The operating window of a public venue: a half-open hour range
 * `[startHour, endHour)` within one day. Windows never wrap past midnight,
 * so a plain comparison decides openness. Venues without an operating
 * schedule carry no hours and are gated by their district alone.
 */
export interface VenueHours {
  /** Start of the operating window (hour, 0–23, inclusive). */
  readonly startHour: number;
  /** End of the operating window (hour, 1–24, exclusive). */
  readonly endHour: number;
}

/** True when `hour` falls inside the venue's operating window. */
export function isVenueOpenAt(hours: VenueHours, hour: number): boolean {
  const h = ((hour % 24) + 24) % 24;
  return h >= hours.startHour && h < hours.endHour;
}

/**
 * Reads a venue's operating hours off a building entity. Kinds without an
 * operating schedule yield null, so callers can gate exactly the venues
 * that publish hours without knowing every landmark factory.
 */
export function venueHoursOf(building: Building): VenueHours | null {
  const hours = (building as { hours?: unknown }).hours;
  if (typeof hours !== "object" || hours === null) {
    return null;
  }
  const { startHour, endHour } = hours as {
    startHour?: unknown;
    endHour?: unknown;
  };
  if (
    typeof startHour !== "number" ||
    !Number.isFinite(startHour) ||
    typeof endHour !== "number" ||
    !Number.isFinite(endHour)
  ) {
    return null;
  }
  return { startHour, endHour };
}
