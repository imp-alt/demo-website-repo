import type { LiveWorld } from "../../sim/live-world.js";
import { ELECTRICITY, WATER } from "../../core/types/index.js";
import type { UtilityId } from "../../sim/municipal/utilities/index.js";
import type { VehiclePurpose } from "../../sim/vehicles/index.js";

// Placement kinds whose entities employ residents, mirroring the shared
// world's own workplace set; kept here so the model derives facts without
// reaching into sim internals.
const WORKPLACE_TYPES: readonly string[] = [
  "office",
  "factory",
  "warehouse",
  "grocery",
  "restaurant",
  "farm",
];

// Kinds that sit on the material side of the economy: they produce, store,
// or hand out goods, so they head the supply-chain panel.
const SUPPLY_CHAIN_TYPES: readonly string[] = [
  "factory",
  "warehouse",
  "grocery",
];

// How many employer rows the employment panel lists before stopping; the
// full ranking still exists in the snapshot for callers that want it.
const TOP_EMPLOYER_LIMIT = 8;

/** One district's slice of the resource-circulation picture. */
export interface DistrictWasteRow {
  /** The district identifier from the generated city. */
  readonly districtId: string;
  /** Waste units the district's registered containers currently hold. */
  readonly wasteStored: number;
  /** Combined capacity of those containers, in waste units. */
  readonly wasteCapacity: number;
  /** Current cleanliness 0–100, or null when the district is unregistered. */
  readonly cleanliness: number | null;
}

/** One utility's supply-versus-demand summary from the network. */
export interface UtilityRow {
  /** The utility identifier ("electricity" or "water"). */
  readonly utilityId: UtilityId;
  /** Registered supply capacity, in units per simulated second. */
  readonly capacity: number;
  /** Units the network can supply right now (zero during an outage). */
  readonly available: number;
  /** Supplied-to-demanded fraction on the latest advance, bounded to 1. */
  readonly availability: number;
  /** Whole units demanded but never supplied, ever. */
  readonly unmetDemand: number;
  /** Whole units consumed since registration. */
  readonly totalConsumed: number;
}

/** The resource-circulation panel: waste flow, cleanliness, and utilities. */
export interface ResourceCirculationSnapshot {
  /** City-wide average cleanliness 0–100. */
  readonly cityCleanliness: number;
  /** Every generated district with its waste load and cleanliness. */
  readonly districts: readonly DistrictWasteRow[];
  /** Electricity and water supply summaries, in that order. */
  readonly utilities: readonly UtilityRow[];
  /** Registered buildings the network could not fully supply on the latest advance. */
  readonly buildingsWithoutSupply: number;
  /** Registered buildings in the utility network. */
  readonly suppliedBuildings: number;
}

/** One district's employment picture, keyed by where residents live. */
export interface DistrictEmploymentRow {
  /** The district identifier from the generated city. */
  readonly districtId: string;
  /** Residents whose home sits in this district. */
  readonly residents: number;
  /** Of those, residents holding a workplace assignment. */
  readonly employed: number;
}

/** Workers aggregated over one workplace building kind. */
export interface WorkplaceKindRow {
  /** The placement kind ("office", "factory", ...). */
  readonly kind: string;
  /** Residents assigned to a workplace of this kind. */
  readonly workers: number;
}

/** One employer building ranked by staffed workers. */
export interface EmployerRow {
  /** The workplace building entity id. */
  readonly buildingId: string;
  /** Human-readable label ("Factory · harbor works"). */
  readonly label: string;
  /** Residents whose work assignment names this building. */
  readonly workers: number;
}

/** The employment panel: who works, where, and for which kind of place. */
export interface EmploymentSnapshot {
  /** Total residents in the shared world. */
  readonly population: number;
  /** Residents holding a workplace assignment. */
  readonly employed: number;
  /** Residents without a workplace assignment. */
  readonly unemployed: number;
  /** Employed divided by population; 0 when nobody lives in the world. */
  readonly employmentRate: number;
  /** Every generated district with resident and employment counts. */
  readonly districts: readonly DistrictEmploymentRow[];
  /** Worker counts per workplace kind, in workplace-type order. */
  readonly workplaceKinds: readonly WorkplaceKindRow[];
  /** Employers ranked by staffed workers, most first; capped for display. */
  readonly topEmployers: readonly EmployerRow[];
}

/** One business row of the performance panel. */
export interface BusinessRow {
  /** The workplace building entity id. */
  readonly buildingId: string;
  /** Human-readable label ("Grocery · market district"). */
  readonly label: string;
  /** The placement kind. */
  readonly kind: string;
  /** The district the placement sits in. */
  readonly districtId: string;
  /** Residents whose work assignment names this building. */
  readonly staffedWorkers: number;
  /** Arrivals journaled at this building across the whole population. */
  readonly recentVisits: number;
  /** False when the utility network left this building unmet on the latest advance; null when unregistered. */
  readonly operational: boolean | null;
  /** Waste units held by this building's registered storage; null when unregistered. */
  readonly wasteStored: number | null;
}

/** The business-performance panel: one observable row per workplace. */
export interface BusinessPerformanceSnapshot {
  /** Every workplace placement, ordered by kind then id for stability. */
  readonly businesses: readonly BusinessRow[];
}

/** One supply-chain node: a production, storage, or retail placement. */
export interface SupplyNodeRow {
  /** The placement building entity id. */
  readonly buildingId: string;
  /** Human-readable label ("Warehouse · harbor works"). */
  readonly label: string;
  /** The placement kind. */
  readonly kind: string;
  /** The district the placement sits in. */
  readonly districtId: string;
  /** Residents whose work assignment names this building. */
  readonly staffedWorkers: number;
  /** False when the utility network left this building unmet; null when unregistered. */
  readonly operational: boolean | null;
}

/** One active shuttle visible to the supply-chain panel. */
export interface VehicleRow {
  /** The vehicle identifier. */
  readonly id: string;
  /** The operational purpose the vehicle fulfils. */
  readonly purpose: VehiclePurpose;
  /** The vehicle's lifecycle state on its latest advance. */
  readonly state: string;
}

/** The supply-chain panel: material nodes plus the shuttles serving them. */
export interface SupplyChainSnapshot {
  /** Factory, warehouse, and grocery placements, ordered by kind then id. */
  readonly nodes: readonly SupplyNodeRow[];
  /** Every registered vehicle with its current purpose and motion state. */
  readonly vehicles: readonly VehicleRow[];
}

/** A full read of the city's economic state across the four panels. */
export interface EconomicObservatorySnapshot {
  /** The clock tick the snapshot was read at. */
  readonly tick: number;
  /** Total residents in the shared world. */
  readonly population: number;
  /** Total building placements in the shared world. */
  readonly buildingCount: number;
  /** Resource circulation: waste, cleanliness, electricity, and water. */
  readonly resourceCirculation: ResourceCirculationSnapshot;
  /** Employment: assignments, shares per district and kind, top employers. */
  readonly employment: EmploymentSnapshot;
  /** Business performance: one observable row per workplace placement. */
  readonly businessPerformance: BusinessPerformanceSnapshot;
  /** Supply chains: material nodes plus active delivery and waste shuttles. */
  readonly supplyChains: SupplyChainSnapshot;
}

/**
 * Reads the shared world into one deterministic snapshot of its economic
 * life: resource circulation (waste loads, cleanliness, utility supply),
 * employment (assignments per district, kind, and employer), business
 * performance (staffing and visit traffic per workplace), and supply chains
 * (production/storage/retail nodes plus active shuttles). Pure observation —
 * nothing here writes to the simulation, touches the DOM, or invents figures
 * the shared systems do not track.
 */
export function readEconomicObservatory(
  world: LiveWorld
): EconomicObservatorySnapshot {
  const {
    scaleWorld,
    populationSim,
    wasteStorageSystem,
    cleanlinessSystem,
    utilityNetwork,
    vehicleSystem,
  } = world;

  const placementById = new Map(
    scaleWorld.city.buildings.map((placement) => [placement.id, placement])
  );
  const labels = buildLabels(scaleWorld.city.buildings);

  // --- Resource circulation ---------------------------------------------------
  const districtWasteRows: DistrictWasteRow[] = [];
  for (const district of scaleWorld.city.districts) {
    let wasteStored = 0;
    let wasteCapacity = 0;
    for (const placement of scaleWorld.city.buildings) {
      if (placement.districtId !== district.id) {
        continue;
      }
      const container = wasteStorageSystem.storageOf(placement.id);
      if (container === null) {
        continue;
      }
      wasteStored += container.total;
      wasteCapacity += container.capacity;
    }
    const cleanliness = cleanlinessSystem.districtOf(district.id);
    districtWasteRows.push({
      districtId: district.id,
      wasteStored,
      wasteCapacity,
      cleanliness: cleanliness?.cleanliness ?? null,
    });
  }

  const utilityRows: UtilityRow[] = [];
  for (const utilityId of [ELECTRICITY, WATER] as const) {
    const supply = utilityNetwork.supplyOf(utilityId);
    utilityRows.push({
      utilityId,
      capacity: supply?.capacity ?? 0,
      available: supply?.available ?? 0,
      availability: supply?.availability ?? 0,
      unmetDemand: supply?.unmetDemand ?? 0,
      totalConsumed: supply?.totalConsumed ?? 0,
    });
  }
  const allUtilityStates = utilityNetwork.allBuildings();
  const buildingsWithoutSupply = allUtilityStates.filter(
    (state) => !state.operational
  ).length;

  const resourceCirculation: ResourceCirculationSnapshot = {
    cityCleanliness: cleanlinessSystem.cityCleanliness(),
    districts: districtWasteRows,
    utilities: utilityRows,
    buildingsWithoutSupply,
    suppliedBuildings: allUtilityStates.length,
  };

  // --- Employment ---------------------------------------------------------------
  const residentsByHomeDistrict = new Map<string, number>();
  const employedByHomeDistrict = new Map<string, number>();
  for (const district of scaleWorld.city.districts) {
    residentsByHomeDistrict.set(district.id, 0);
    employedByHomeDistrict.set(district.id, 0);
  }
  const workersByKind = new Map<string, number>();
  for (const kind of WORKPLACE_TYPES) {
    workersByKind.set(kind, 0);
  }
  const workersByBuilding = new Map<string, number>();
  let employed = 0;
  for (const citizen of populationSim.citizens) {
    const home =
      citizen.homeBuildingId !== null
        ? placementById.get(citizen.homeBuildingId)
        : undefined;
    if (home !== undefined) {
      residentsByHomeDistrict.set(
        home.districtId,
        (residentsByHomeDistrict.get(home.districtId) ?? 0) + 1
      );
    }
    if (citizen.workBuildingId === null) {
      continue;
    }
    employed += 1;
    if (home !== undefined) {
      employedByHomeDistrict.set(
        home.districtId,
        (employedByHomeDistrict.get(home.districtId) ?? 0) + 1
      );
    }
    const workplace = placementById.get(citizen.workBuildingId);
    if (workplace !== undefined) {
      workersByKind.set(
        workplace.type,
        (workersByKind.get(workplace.type) ?? 0) + 1
      );
    }
    workersByBuilding.set(
      citizen.workBuildingId,
      (workersByBuilding.get(citizen.workBuildingId) ?? 0) + 1
    );
  }
  const population = populationSim.citizens.length;

  const allEmployerRows = [...workersByBuilding.entries()]
    .map(([buildingId, workers]) => ({
      buildingId,
      label: labels.get(buildingId) ?? buildingId,
      workers,
    }))
    .sort(
      (a, b) =>
        b.workers - a.workers || a.buildingId.localeCompare(b.buildingId)
    );

  const employment: EmploymentSnapshot = {
    population,
    employed,
    unemployed: population - employed,
    employmentRate: population > 0 ? employed / population : 0,
    districts: scaleWorld.city.districts.map((district) => ({
      districtId: district.id,
      residents: residentsByHomeDistrict.get(district.id) ?? 0,
      employed: employedByHomeDistrict.get(district.id) ?? 0,
    })),
    workplaceKinds: WORKPLACE_TYPES.map((kind) => ({
      kind,
      workers: workersByKind.get(kind) ?? 0,
    })),
    topEmployers: allEmployerRows.slice(0, TOP_EMPLOYER_LIMIT),
  };

  // --- Business performance -------------------------------------------------------
  // Visit traffic: every citizen's bounded arrival journal, counted per
  // destination building. Journals cap at a handful of entries each, so this
  // reads "recent" visits rather than lifetime totals — the only arrival
  // truth the shared simulation keeps.
  const visitsByBuilding = new Map<string, number>();
  for (const citizen of populationSim.citizens) {
    for (const arrival of populationSim.arrivalsOf(citizen.id)) {
      visitsByBuilding.set(
        arrival.buildingId,
        (visitsByBuilding.get(arrival.buildingId) ?? 0) + 1
      );
    }
  }

  const businesses: BusinessRow[] = scaleWorld.city.buildings
    .filter((placement) => WORKPLACE_TYPES.includes(placement.type))
    .map((placement) => {
      const utility = utilityNetwork.buildingOf(placement.id);
      const storage = wasteStorageSystem.storageOf(placement.id);
      return {
        buildingId: placement.id,
        label: labels.get(placement.id) ?? placement.id,
        kind: placement.type,
        districtId: placement.districtId,
        staffedWorkers: workersByBuilding.get(placement.id) ?? 0,
        recentVisits: visitsByBuilding.get(placement.id) ?? 0,
        operational: utility?.operational ?? null,
        wasteStored: storage?.total ?? null,
      };
    })
    .sort(
      (a, b) =>
        a.kind.localeCompare(b.kind) || a.buildingId.localeCompare(b.buildingId)
    );

  const businessPerformance: BusinessPerformanceSnapshot = { businesses };

  // --- Supply chains -----------------------------------------------------------------
  const nodes: SupplyNodeRow[] = scaleWorld.city.buildings
    .filter((placement) => SUPPLY_CHAIN_TYPES.includes(placement.type))
    .map((placement) => {
      const utility = utilityNetwork.buildingOf(placement.id);
      return {
        buildingId: placement.id,
        label: labels.get(placement.id) ?? placement.id,
        kind: placement.type,
        districtId: placement.districtId,
        staffedWorkers: workersByBuilding.get(placement.id) ?? 0,
        operational: utility?.operational ?? null,
      };
    })
    .sort(
      (a, b) =>
        a.kind.localeCompare(b.kind) || a.buildingId.localeCompare(b.buildingId)
    );

  const vehicles = vehicleSystem.listVehicleIds().flatMap((vehicleId) => {
    const snapshot = vehicleSystem.vehicleOf(vehicleId);
    if (snapshot === null) {
      return [];
    }
    return [
      {
        id: snapshot.id,
        purpose: snapshot.purpose,
        state: snapshot.state,
      },
    ];
  });

  const supplyChains: SupplyChainSnapshot = { nodes, vehicles };

  return {
    tick: world.clock.currentTick,
    population,
    buildingCount: scaleWorld.city.buildings.length,
    resourceCirculation,
    employment,
    businessPerformance,
    supplyChains,
  };
}

/**
 * Display labels for every placement: capitalized kind plus the district it
 * sits in ("Warehouse · harbor works"). Mirrors the citizen observatory's
 * labelling so the same building reads the same way across views.
 */
function buildLabels(
  placements: ReadonlyArray<{ id: string; type: string; districtId: string }>
): Map<string, string> {
  const labels = new Map<string, string>();
  for (const placement of placements) {
    const type =
      placement.type.charAt(0).toUpperCase() + placement.type.slice(1);
    labels.set(
      placement.id,
      `${type} · ${placement.districtId.replaceAll("-", " ")}`
    );
  }
  return labels;
}
