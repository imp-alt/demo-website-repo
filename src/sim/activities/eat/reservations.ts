import type { Building } from "../../../core/types/index.js";

/**
 * A capacity-reservation ledger for restaurant and cafe seating.
 *
 * A seat is held in one of two states: `reserved` (booked while the
 * citizen walks over) or `occupied` (the reservation was consumed and
 * the citizen is dining). `release` frees a seat in either state. The
 * bound is `building.capacity`: a reservation is refused when the seats
 * already held for the building — reserved plus occupied — would exceed
 * it. Times, timers, and randomness play no part: state changes only
 * when a caller invokes a method.
 */
export class ReservationLedger {
  private readonly reserved = new Map<string, Set<string>>();
  private readonly occupied = new Map<string, Set<string>>();

  private seatsFor(buildingId: string): {
    reserved: Set<string>;
    occupied: Set<string>;
  } {
    let reserved = this.reserved.get(buildingId);
    if (!reserved) {
      reserved = new Set<string>();
      this.reserved.set(buildingId, reserved);
    }
    let occupied = this.occupied.get(buildingId);
    if (!occupied) {
      occupied = new Set<string>();
      this.occupied.set(buildingId, occupied);
    }
    return { reserved, occupied };
  }

  /**
   * Books a seat for `citizenId` at `building`, bounded by the building's
   * capacity. Returns true when the citizen holds a seat afterwards —
   * including when it already held one, which is not an error — and
   * false when the building is full and no new seat could be given.
   */
  reserve(citizenId: string, building: Building): boolean {
    const capacity = Math.max(0, building.capacity);
    const seats = this.seatsFor(building.id);
    if (seats.reserved.has(citizenId) || seats.occupied.has(citizenId)) {
      return true;
    }
    if (seats.reserved.size + seats.occupied.size >= capacity) {
      return false;
    }
    seats.reserved.add(citizenId);
    return true;
  }

  /**
   * Consumes `citizenId`'s reservation at `building`: the seat moves from
   * reserved to occupied and is held for the meal. Returns false when the
   * citizen holds no reservation to consume, so dining never fabricates
   * capacity.
   */
  consume(citizenId: string, building: Building): boolean {
    const seats = this.seatsFor(building.id);
    if (!seats.reserved.has(citizenId)) {
      return false;
    }
    seats.reserved.delete(citizenId);
    seats.occupied.add(citizenId);
    return true;
  }

  /**
   * Frees `citizenId`'s seat at `building`, whether it is still reserved
   * or occupied. Returns false when the citizen held no seat, so a
   * duplicate release is a no-op rather than an error.
   */
  release(citizenId: string, building: Building): boolean {
    const seats = this.seatsFor(building.id);
    const wasReserved = seats.reserved.delete(citizenId);
    const wasOccupied = seats.occupied.delete(citizenId);
    return wasReserved || wasOccupied;
  }

  /** Number of citizens holding a booked-but-not-yet-dining seat. */
  reservedCount(buildingId: string): number {
    return this.reserved.get(buildingId)?.size ?? 0;
  }

  /** Number of citizens whose reservation was consumed and who are dining. */
  occupiedCount(buildingId: string): number {
    return this.occupied.get(buildingId)?.size ?? 0;
  }

  /** True when `citizenId` holds any seat (reserved or occupied). */
  isSeated(citizenId: string, buildingId: string): boolean {
    const seats = this.seatsFor(buildingId);
    return seats.reserved.has(citizenId) || seats.occupied.has(citizenId);
  }
}
