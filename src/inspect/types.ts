import type {
  Building,
  Citizen,
  Position,
  Resource,
} from "../core/types/index.js";
import type { ClockState, TickId } from "../sim/clock/index.js";
import type { DistrictKind } from "../world/districts/types.js";
import type { BusinessFinancesState } from "../sim/economy/business/index.js";
import type {
  EmploymentState,
  VacancyState,
} from "../sim/economy/employment/index.js";
import type {
  ProductionState,
  StorageState,
} from "../sim/economy/production/index.js";
import type {
  WasteGenerationState,
  WasteContainerState,
} from "../sim/waste/generation/index.js";
import type {
  CityTrafficState,
  SegmentCongestionState,
} from "../sim/traffic/index.js";

/**
 * Current state of a citizen, as exposed by the inspection API.
 *
 * Includes the citizen's needs, current activity, location, and
 * references to home/work buildings.
 */
export interface CitizenState {
  /** The citizen's unique identifier. */
  readonly id: string;

  /** Display name. */
  readonly name: string;

  /** Current needs (e.g. hunger, thirst, energy) as 0–1 values. */
  readonly needs: Record<string, number>;

  /** Current activity, or null if idle. */
  readonly currentActivity: string | null;

  /** Current world-space position. */
  readonly position: Position;

  /** ID of the citizen's home building, or null if unassigned. */
  readonly homeBuildingId: string | null;

  /** ID of the citizen's work building, or null if unemployed. */
  readonly workBuildingId: string | null;

  /** Current money balance. */
  readonly money: { readonly amount: number; readonly currency: string };
}

/**
 * Current state of a building, as exposed by the inspection API.
 *
 * Includes occupancy, inventory, and schedule information.
 */
export interface BuildingState {
  /** The building's unique identifier. */
  readonly id: string;

  /** Building type (e.g. "residential", "commercial", "industrial"). */
  readonly type: string;

  /** World-space position of the building. */
  readonly position: Position;

  /** Maximum occupancy capacity. */
  readonly capacity: number;

  /** IDs of citizens currently inside the building. */
  readonly occupants: readonly string[];

  /** Current inventory/resources stored in the building. */
  readonly inventory: readonly Resource[];

  /**
   * Schedule entries describing what activities occur and when.
   * Each entry maps a time-of-day range to an activity label.
   */
  readonly schedule: readonly ScheduleEntry[];
}

/** A time-of-day range mapped to an activity. */
export interface ScheduleEntry {
  /** Start of the time range (hour, 0–23). */
  readonly startHour: number;

  /** End of the time range (hour, 1–24, exclusive). */
  readonly endHour: number;

  /** Activity label for this time slot. */
  readonly activity: string;
}

/**
 * One neighbourhood of the generated city, as exposed by the inspection
 * API: which kind it is, where it lies, and which buildings sit in it.
 */
export interface DistrictState {
  /** The district identifier from the world definition. */
  readonly id: string;

  /** Neighbourhood kind driving the district's day/night activity. */
  readonly kind: DistrictKind;

  /** Bounding box covering every block assigned to the district. */
  readonly bounds: {
    readonly minX: number;
    readonly maxX: number;
    readonly minZ: number;
    readonly maxZ: number;
  };

  /** Ids of the buildings placed inside the district. */
  readonly buildingIds: readonly string[];
}

/**
 * Current world state, as exposed by the inspection API.
 *
 * Provides a high-level view of the simulation: current tick,
 * time-of-day, population count, and clock state.
 */
export interface WorldState {
  /** Current simulation tick identifier. */
  readonly tickId: TickId;

  /** Current time of day in hours (0–24, fractional). */
  readonly timeOfDay: number;

  /** Total number of citizens in the simulation. */
  readonly population: number;

  /** Total number of buildings in the simulation. */
  readonly buildingCount: number;

  /** Whether the simulation clock is running or paused. */
  readonly clockState: ClockState;

  /** Current tick rate (ticks per second). */
  readonly tickRate: number;
}

/**
 * The inspection API — a typed interface for querying simulation state.
 *
 * UI views (observatory panels, selection panels, debug overlays) use
 * this API to read simulation data without coupling to the simulation
 * internals. All methods are read-only; they must not mutate state.
 *
 * ## Usage
 *
 * ```ts
 * const citizen = api.getCitizenState("citizen-42");
 * const building = api.getBuildingState("building-7");
 * const world = api.getWorldState();
 * ```
 */
export interface InspectionAPI {
  /**
   * Select a citizen by ID and return their current state.
   *
   * Returns null if the citizen does not exist.
   */
  getCitizenState(id: string): CitizenState | null;

  /**
   * Select a building by ID and return its current state.
   *
   * Returns null if the building does not exist.
   */
  getBuildingState(id: string): BuildingState | null;

  /**
   * Get the current world state (tick, time, population, clock).
   */
  getWorldState(): WorldState;

  /**
   * List all citizen IDs currently in the simulation.
   */
  listCitizenIds(): readonly string[];

  /**
   * List all building IDs currently in the simulation.
   */
  listBuildingIds(): readonly string[];

  /**
   * Get a citizen by their full sim entity reference.
   *
   * Returns the underlying Citizen interface from core types.
   * Returns null if not found.
   */
  selectCitizen(id: string): Citizen | null;

  /**
   * Get a building by their full sim entity reference.
   *
   * Returns the underlying Building interface from core types.
   * Returns null if not found.
   */
  selectBuilding(id: string): Building | null;

  /**
   * Get the financial state of a business — cumulative revenue from sales,
   * cumulative operating costs, derived profit, and whether the business
   * is unprofitable.
   *
   * Returns null if the business has no financial history.
   */
  getBusinessFinances(businessId: string): BusinessFinancesState | null;

  /**
   * Get the vacancy state of a business — the positions still open for
   * application, in posting order, and the positions already filled, with
   * the citizen holding each filled position.
   *
   * Returns null if the business has posted no vacancies.
   */
  getVacancies(businessId: string): VacancyState | null;

  /**
   * Get the employment state of a citizen — the business and position the
   * citizen fills through a filled vacancy.
   *
   * Returns null if the citizen holds no employment record.
   */
  getEmployment(citizenId: string): EmploymentState | null;

  /**
   * Get the production state of a registered factory — the resource it
   * produces, its rate, the units generated and stored, and its storage.
   *
   * Returns null if the factory is not registered for production.
   */
  getProduction(factoryId: string): ProductionState | null;

  /**
   * Get the state of a production storage — capacity, typed contents,
   * stored total, and units refused while full.
   *
   * Returns null if no factory produces into the storage.
   */
  getStorage(storageId: string): StorageState | null;

  /**
   * List the IDs of every factory registered for resource production.
   */
  listFactoryIds(): readonly string[];

  /**
   * Get the waste-generation state of a registered source — a citizen or
   * business — the units its activities generated, the units its container
   * stored, and the units the container refused.
   *
   * Returns null if the source is not registered for waste generation.
   */
  getWasteGeneration(sourceId: string): WasteGenerationState | null;

  /**
   * Get the state of a waste container — its kind, capacity, contents,
   * stored total, and units refused while full.
   *
   * Returns null if no container with that id is registered.
   */
  getWasteContainer(containerId: string): WasteContainerState | null;

  /**
   * List the IDs of every registered waste container.
   */
  listWasteContainerIds(): readonly string[];

  /**
   * List every district of the generated city with its kind, bounds, and
   * the buildings inside it, so neighbourhood layouts can be inspected.
   */
  listDistricts(): readonly DistrictState[];

  /**
   * Get one district by id and return its state.
   *
   * Returns null if the district does not exist.
   */
  getDistrict(id: string): DistrictState | null;

  /**
   * Get the traffic congestion state of a road segment — its real vehicle
   * load, the rush-hour demand it carries, its density, congestion level,
   * and the speed factor vehicles receive on it.
   *
   * Returns null if the id is not an observed road segment.
   */
  getTrafficSegment(segmentId: string): SegmentCongestionState | null;

  /**
   * List the IDs of every observed road segment, using the stable
   * segment keys the traffic subsystem reports.
   */
  listTrafficSegmentIds(): readonly string[];

  /**
   * Get the citywide traffic summary — hour of day, rush-hour status,
   * occupied segments, average and peak congestion, and the busiest
   * segment.
   */
  getCityTraffic(): CityTrafficState;
}
