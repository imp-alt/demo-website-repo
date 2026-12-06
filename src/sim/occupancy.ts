import type { Building, Citizen } from "../core/types/index.js";
import type { OccupancyRecord } from "./occupancy-types.js";

/**
 * Tracks which citizens are inside which buildings.
 *
 * Occupancy lives entirely in this tracker: the frozen Citizen and Building
 * interfaces are never mutated, and `Building.occupants` is not the source
 * of truth. At most one open record exists per citizen; entering while
 * already inside is ignored, and exiting without an open record — or from a
 * building other than the open one — is a no-op. Times are simulation
 * seconds supplied by the caller and are recorded verbatim.
 */
export class OccupancyTracker {
  private readonly openByCitizen = new Map<string, OccupancyRecord>();
  private readonly history: OccupancyRecord[] = [];

  /**
   * Records that `citizen` entered `building` at `time`.
   *
   * Returns false when the citizen is already inside a building; the
   * duplicate entry is ignored and no record is created.
   */
  enterBuilding(citizen: Citizen, building: Building, time: number): boolean {
    if (this.openByCitizen.has(citizen.id)) {
      return false;
    }

    const record: OccupancyRecord = {
      citizenId: citizen.id,
      buildingId: building.id,
      entryTime: time,
      exitTime: null,
    };
    this.openByCitizen.set(citizen.id, record);
    this.history.push(record);
    return true;
  }

  /**
   * Records that `citizen` exited `building` at `time`.
   *
   * Returns false when there is no open record for the citizen in that
   * building; the exit is a no-op and no record is touched.
   */
  exitBuilding(citizen: Citizen, building: Building, time: number): boolean {
    const record = this.openByCitizen.get(citizen.id);
    if (!record || record.buildingId !== building.id) {
      return false;
    }

    record.exitTime = time;
    this.openByCitizen.delete(citizen.id);
    return true;
  }

  /** Ids of the citizens currently inside `building`. */
  getOccupants(building: Building): readonly string[] {
    const occupants: string[] = [];
    for (const record of this.openByCitizen.values()) {
      if (record.buildingId === building.id) {
        occupants.push(record.citizenId);
      }
    }
    return occupants;
  }

  /** Number of citizens currently inside `building`. */
  occupancyCount(building: Building): number {
    return this.getOccupants(building).length;
  }

  /** True when `citizenId` is inside any building. */
  isOccupied(citizenId: string): boolean {
    return this.openByCitizen.has(citizenId);
  }

  /** The open record for `citizenId`, or null when the citizen is outside. */
  getRecord(citizenId: string): OccupancyRecord | null {
    return this.openByCitizen.get(citizenId) ?? null;
  }

  /** Every record ever created, in creation order; `exitTime` null = inside. */
  getHistory(): readonly OccupancyRecord[] {
    return this.history;
  }
}
