import type { Building, Citizen } from "../../core/types/index.js";
import type { ClockState, TickId, TickRate } from "../../sim/clock/index.js";
import type {
  ActivityHistoryTracker,
  ActivityRecord,
} from "../../sim/history/index.js";
import type { BuildingState, CitizenState } from "../../inspect/types.js";

/** Live world facts the panel header reports alongside an entity. */
export interface InspectionContext {
  /** The tick the state was read at. */
  readonly tick: TickId;
  readonly tickRate: TickRate;
  readonly clockState: ClockState;
  /** Current time of day in hours (0–24, fractional). */
  readonly hourOfDay: number;
}

/** How the inspection source reaches the live world. */
export interface InspectionSourceOptions {
  readonly citizens: readonly Citizen[];
  readonly buildings: readonly Building[];
  /** The M2.11 bounded per-citizen activity log; empty until wired. */
  readonly history: ActivityHistoryTracker;
  /** Called on every read so context never goes stale between ticks. */
  readonly context: () => InspectionContext;
}

/**
 * Read-only access to selected entities for the inspection panel.
 *
 * This is the subset of the S6 `InspectionAPI` contract the panel consumes;
 * the remaining interface methods expose subsystems (production, waste,
 * traffic, districts) that no view on this page reads yet. Everything here
 * maps a frozen core entity into the shared inspection state shapes without
 * mutating anything.
 */
export interface InspectionSource {
  /** One citizen's identity, needs, activity, location, and money. */
  getCitizenState(id: string): CitizenState | null;

  /** One building's type, location, capacity, and occupants. */
  getBuildingState(id: string): BuildingState | null;

  /** The citizen's recent activities, newest first. */
  getCitizenHistory(id: string, limit?: number): readonly ActivityRecord[];

  /** The live simulation context for the panel header. */
  getContext(): InspectionContext;
}

/**
 * Builds an {@link InspectionSource} over live sim entities.
 *
 * Inventory and schedule come back empty: no subsystem on this page tracks
 * them, and inventing entries would misreport simulation truth. Buildings
 * keep their entity-reported occupancy; nothing here writes.
 */
export function createInspectionSource(
  options: InspectionSourceOptions
): InspectionSource {
  const citizensById = new Map<string, Citizen>(
    options.citizens.map((citizen) => [citizen.id, citizen])
  );
  const buildingsById = new Map<string, Building>(
    options.buildings.map((building) => [building.id, building])
  );

  return {
    getCitizenState(id: string): CitizenState | null {
      const citizen = citizensById.get(id);
      if (citizen === undefined) {
        return null;
      }
      return {
        id: citizen.id,
        name: citizen.name,
        needs: { ...citizen.needs },
        currentActivity: citizen.currentActivity,
        position: { ...citizen.position },
        homeBuildingId: citizen.homeBuildingId,
        workBuildingId: citizen.workBuildingId,
        money: { ...citizen.money },
      };
    },

    getBuildingState(id: string): BuildingState | null {
      const building = buildingsById.get(id);
      if (building === undefined) {
        return null;
      }
      return {
        id: building.id,
        type: building.type,
        position: { ...building.position },
        capacity: building.capacity,
        occupants: [...building.occupants],
        inventory: [],
        schedule: [],
      };
    },

    getCitizenHistory(id: string, limit?: number): readonly ActivityRecord[] {
      return options.history.recent(id, limit);
    },

    getContext(): InspectionContext {
      return options.context();
    },
  };
}
