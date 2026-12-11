import type { Position } from "../../core/types/index.js";
import type { LiveWorld } from "../../sim/live-world.js";
import type { WasteContainerState } from "../../sim/waste/generation/index.js";

/** One registered waste container: building storage or public bin. */
export interface WasteContainerReadout {
  /** The container identifier from the shared waste ledger. */
  readonly containerId: string;
  /** Whether this is a building's storage or a public bin. */
  readonly kind: WasteContainerState["kind"];
  /** Units the container currently holds. */
  readonly total: number;
  /** Maximum units the container can hold. */
  readonly capacity: number;
  /** Cumulative units refused because the container was full. */
  readonly refusedUnits: number;
}

/** One waste-purpose shuttle on the road network. */
export interface WasteShuttleReadout {
  /** The vehicle identifier. */
  readonly id: string;
  /** Lifecycle state at the snapshot moment. */
  readonly state: string;
  /** Current position in world space. */
  readonly position: Position;
  /** Registered destination in world space. */
  readonly destination: Position;
}

/** Citywide waste state: every container plus the shuttles serving them. */
export interface WasteSnapshot {
  /** One row per registered container, buildings first then bins. */
  readonly containers: readonly WasteContainerReadout[];
  /** Building-storage containers among the rows above. */
  readonly buildingStorageCount: number;
  /** Public-bin containers among the rows above. */
  readonly publicBinCount: number;
  /** Sum of `total` across every container. */
  readonly totalHeld: number;
  /** Sum of `capacity` across every container. */
  readonly totalCapacity: number;
  /** Sum of `refusedUnits` across every container. */
  readonly totalRefusedUnits: number;
  /** Containers holding their maximum and refusing new deposits. */
  readonly overflowingContainers: readonly WasteContainerReadout[];
  /** Waste-purpose vehicles; empty when no shuttle is registered. */
  readonly shuttles: readonly WasteShuttleReadout[];
}

/** One utility's supply reading for the snapshot moment. */
export interface UtilitySupplyReadout {
  /** "electricity" or "water". */
  readonly utilityId: string;
  /** Supply capacity in units per simulated second. */
  readonly capacity: number;
  /** What the grid can supply right now; zero during an outage. */
  readonly available: number;
  /** Cumulative units supplied since registration. */
  readonly totalConsumed: number;
  /** Cumulative demand the grid could not meet. */
  readonly unmetDemand: number;
  /** Latest-advance availability in [0, 1]. */
  readonly availability: number;
}

/** Citywide utilities state: supply lines plus the operational count. */
export interface UtilitiesSnapshot {
  /** One row each for electricity and water. */
  readonly supplies: readonly UtilitySupplyReadout[];
  /** Buildings registered with the utility network. */
  readonly registeredBuildings: number;
  /** Buildings whose latest advance left any demand unmet. */
  readonly nonOperationalBuildings: number;
  /** Outages still in progress: supply zero until restored. */
  readonly activeOutages: readonly string[];
  /** Every outage the network recorded, oldest first; endedAt null = open. */
  readonly outages: readonly {
    readonly utilityId: string;
    readonly startedAt: number;
    readonly endedAt: number | null;
  }[];
}

/** One district's environmental condition. */
export interface DistrictEnvironmentReadout {
  /** The district identifier. */
  readonly districtId: string;
  /** Cleanliness in [0, 100]; recovers to the maximum when containers empty. */
  readonly cleanliness: number;
  /** Waste units the district's containers currently hold. */
  readonly wasteHeld: number;
  /** Containers grouped into this district. */
  readonly containerCount: number;
}

/** Citywide environment state: the city metric plus one row per district. */
export interface EnvironmentSnapshot {
  /** Average cleanliness across every registered district, [0, 100]. */
  readonly cityCleanliness: number;
  /** One row per registered district, in first-seen order. */
  readonly districts: readonly DistrictEnvironmentReadout[];
}

/** Per-district service coverage derived from existing reads. */
export interface CoverageReadout {
  /** The district identifier. */
  readonly districtId: string;
  /** Generated placements whose block lies in this district. */
  readonly buildingCount: number;
  /**
   * Buildings covered by both services: registered operational on the
   * utility network and holding no refused waste deposits.
   */
  readonly coveredBuildings: number;
  /** coveredBuildings / buildingCount in [0, 1]; 0 for an empty district. */
  readonly coverage: number;
  /** True when the district has buildings but none are covered. */
  readonly uncovered: boolean;
}

/** Service coverage: which districts' buildings actually receive both. */
export interface CoverageSnapshot {
  /** One row per district that generated buildings into it. */
  readonly districts: readonly CoverageReadout[];
  /** Districts listed above with no covered building. */
  readonly uncoveredDistricts: readonly CoverageReadout[];
}

/** The full Municipal Services read: waste, utilities, environment, coverage. */
export interface MunicipalServicesSnapshot {
  /** Waste containers, totals, overflow, and the waste shuttle. */
  readonly waste: WasteSnapshot;
  /** Electricity and water supply, operational counts, outage history. */
  readonly utilities: UtilitiesSnapshot;
  /** City cleanliness and per-district environmental condition. */
  readonly environment: EnvironmentSnapshot;
  /** Derived per-district coverage over generated placements. */
  readonly coverage: CoverageSnapshot;
}

const ELECTRICITY_AND_WATER = ["electricity", "water"] as const;

/**
 * Reads municipal-services state out of the shared live world without
 * stepping anything: waste storage and the waste shuttle, the utility
 * network's supply ledgers, per-district cleanliness, and coverage derived
 * from those same reads joined with the generated placement list. Every
 * figure comes from an existing seam the simulation owns.
 */
export function readMunicipalServices(
  world: LiveWorld
): MunicipalServicesSnapshot {
  // --- Waste ---------------------------------------------------------------
  const containers: WasteContainerReadout[] = [];
  let buildingStorageCount = 0;
  for (const buildingId of world.wasteStorageSystem.listBuildingStorageIds()) {
    const state = world.wasteStorageSystem.storageOf(buildingId);
    if (!state) {
      continue;
    }
    buildingStorageCount += 1;
    containers.push({
      containerId: state.containerId,
      kind: state.kind,
      total: state.total,
      capacity: state.capacity,
      refusedUnits: state.refusedUnits,
    });
  }
  let publicBinCount = 0;
  for (const binId of world.wasteStorageSystem.listPublicBinIds()) {
    const state = world.wasteStorageSystem.binOf(binId);
    if (!state) {
      continue;
    }
    publicBinCount += 1;
    containers.push({
      containerId: state.containerId,
      kind: state.kind,
      total: state.total,
      capacity: state.capacity,
      refusedUnits: state.refusedUnits,
    });
  }

  const shuttles: WasteShuttleReadout[] = [];
  for (const vehicleId of world.vehicleSystem.listVehicleIds()) {
    const vehicle = world.vehicleSystem.vehicleOf(vehicleId);
    if (!vehicle || vehicle.purpose !== "waste") {
      continue;
    }
    shuttles.push({
      id: vehicle.id,
      state: vehicle.state,
      position: vehicle.position,
      destination: vehicle.destination,
    });
  }

  let totalHeld = 0;
  let totalCapacity = 0;
  let totalRefusedUnits = 0;
  const overflowingContainers: WasteContainerReadout[] = [];
  for (const container of containers) {
    totalHeld += container.total;
    totalCapacity += container.capacity;
    totalRefusedUnits += container.refusedUnits;
    if (container.total >= container.capacity) {
      overflowingContainers.push(container);
    }
  }

  const waste: WasteSnapshot = {
    containers,
    buildingStorageCount,
    publicBinCount,
    totalHeld,
    totalCapacity,
    totalRefusedUnits,
    overflowingContainers,
    shuttles,
  };

  // --- Utilities -------------------------------------------------------------
  const supplies: UtilitySupplyReadout[] = [];
  for (const utilityId of ELECTRICITY_AND_WATER) {
    const supply = world.utilityNetwork.supplyOf(utilityId);
    if (!supply) {
      continue;
    }
    supplies.push({
      utilityId: supply.utilityId,
      capacity: supply.capacity,
      available: supply.available,
      totalConsumed: supply.totalConsumed,
      unmetDemand: supply.unmetDemand,
      availability: supply.availability,
    });
  }
  const allBuildings = world.utilityNetwork.allBuildings();
  const utilities: UtilitiesSnapshot = {
    supplies,
    registeredBuildings: allBuildings.length,
    nonOperationalBuildings: allBuildings.filter((b) => !b.operational).length,
    activeOutages: world.utilityNetwork
      .outageHistory()
      .filter((o) => o.endedAt === null)
      .map((o) => o.utilityId),
    outages: world.utilityNetwork.outageHistory().map((o) => ({
      utilityId: o.utilityId,
      startedAt: o.startedAt,
      endedAt: o.endedAt,
    })),
  };

  // --- Environment -------------------------------------------------------------
  const districts = world.cleanlinessSystem.listDistrictIds();
  const districtRows: DistrictEnvironmentReadout[] = [];
  for (const districtId of districts) {
    const district = world.cleanlinessSystem.districtOf(districtId);
    if (!district) {
      continue;
    }
    districtRows.push({
      districtId: district.districtId,
      cleanliness: district.cleanliness,
      wasteHeld: district.wasteHeld,
      containerCount: district.containerIds.length,
    });
  }
  const environment: EnvironmentSnapshot = {
    cityCleanliness: world.cleanlinessSystem.cityCleanliness(),
    districts: districtRows,
  };

  // --- Coverage ------------------------------------------------------------------
  // Coverage joins the generated placement list with the two service reads:
  // a placement is covered when its building is operational on the utility
  // network and its waste storage refuses nothing. No new sim quantity —
  // the view derives the ratio from figures the systems already keep.
  const coveredByDistrict = new Map<string, number>();
  const totalCountByDistrict = new Map<string, number>();
  for (const placement of world.scaleWorld.city.buildings) {
    totalCountByDistrict.set(
      placement.districtId,
      (totalCountByDistrict.get(placement.districtId) ?? 0) + 1
    );
    const utility = world.utilityNetwork.buildingOf(placement.id);
    const storage = world.wasteStorageSystem.storageOf(placement.id);
    const utilityOk = utility !== null && utility.operational;
    const wasteOk = storage === null || storage.refusedUnits === 0;
    if (utilityOk && wasteOk) {
      coveredByDistrict.set(
        placement.districtId,
        (coveredByDistrict.get(placement.districtId) ?? 0) + 1
      );
    }
  }
  const coverageRows: CoverageReadout[] = [];
  for (const [districtId, buildingCount] of totalCountByDistrict) {
    const coveredBuildings = coveredByDistrict.get(districtId) ?? 0;
    coverageRows.push({
      districtId,
      buildingCount,
      coveredBuildings,
      coverage: buildingCount === 0 ? 0 : coveredBuildings / buildingCount,
      uncovered: buildingCount > 0 && coveredBuildings === 0,
    });
  }
  coverageRows.sort((a, b) => a.districtId.localeCompare(b.districtId));
  const coverage: CoverageSnapshot = {
    districts: coverageRows,
    uncoveredDistricts: coverageRows.filter((row) => row.uncovered),
  };

  return { waste, utilities, environment, coverage };
}
