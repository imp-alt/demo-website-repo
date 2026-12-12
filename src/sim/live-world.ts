import type { Position } from "../core/types/index.js";
import { ELECTRICITY, FOOD, WATER } from "../core/types/index.js";
import { AdaptiveUpdatePolicy } from "./adaptive/index.js";
import { FixedTickClock, makeTickRate } from "./clock/index.js";
import {
  createScaleCityWorld,
  PopulationSim,
  type ScaleCityWorld,
} from "./population.js";
import { buildSettlementLinks } from "../world/settlements/links.js";
import { createTerrainQueries } from "../world/terrain/index.js";
import type { BuildingPlacement } from "../world/generation/types.js";
import { TrafficSystem } from "./traffic/index.js";
import { TradeSystem } from "./trade/index.js";
import { TransitSystem } from "./transit/index.js";
import { RailSystem, buildRailPaths } from "./rail/index.js";
import { VehicleSystem } from "./vehicles/index.js";
import { WasteStorageSystem } from "./waste/storage/index.js";
import { CleanlinessSystem } from "./environment/cleanliness/index.js";
import {
  type BuildingRates,
  UtilityNetwork,
} from "./municipal/utilities/index.js";
import { CITY_WALK_SPEED } from "./movement-types.js";

/** World units per simulated second for road-network shuttles. Three times
 * the generated-city walk speed (CITY_WALK_SPEED) so road trips stay quicker
 * than foot trips without dominating the frame; buses run at 1.5×. */
export const VEHICLE_SPEED = 30;

/**
 * Train speed in world units per simulated second. The rail backbone runs
 * well above the road shuttles and buses, which is what makes cross-
 * settlement trips faster by train than by road.
 */
export const TRAIN_SPEED = VEHICLE_SPEED * 2.5;

/** Seconds between scheduled departures of consecutive trains on one line. */
export const TRAIN_HEADWAY_SECONDS = 40;

/** Riders one train carries; a full train skips boarding until space frees. */
export const TRAIN_CAPACITY = 48;

/**
 * Time model — docs/simulation-model.md owns the prose. At 1× speed the
 * clock fires {@link TICK_RATE_HZ} ticks per real second and every tick
 * advances simulated time by {@link LIVE_TICK_SECONDS}, so one simulated
 * second elapses per real second. A simulated day (24 in-world hours)
 * spans {@link SIM_DAY_SECONDS} simulated seconds, which play out in
 * {@link REAL_SECONDS_PER_SIM_DAY} real seconds — four minutes — keeping a
 * full daily life cycle observable. Every system stepped from stepTick
 * receives the tick interval, so its rates stay per-simulated-second.
 */
/**
 * Simulation ticks fired per real second at 1× speed.
 */
export const TICK_RATE_HZ = 2;

/** Simulated seconds one simulation tick advances. */
export const LIVE_TICK_SECONDS = 0.5;

/** Simulated seconds spanned by one simulated day (24 in-world hours). */
export const SIM_DAY_SECONDS = 240;

/** Real seconds one simulated day takes at 1× speed. */
export const REAL_SECONDS_PER_SIM_DAY =
  SIM_DAY_SECONDS / (LIVE_TICK_SECONDS * TICK_RATE_HZ);

// --- Systems feeding the simulation overlays ---------------------------------
// The waste ledger registers one storage container per generated placement;
// cleanliness groups those containers by district. The utility network
// registers every building with kind-based consumption rates and supplies
// sized above total demand. All three are pure state modules — stepTick
// drives them, and consumers only read snapshots.
const WASTE_CONTAINER_CAPACITY = 40;

// Headroom keeps whole-unit supply ahead of per-tick demand so the grid reads
// operational; availability stays a derived network quantity.
const UTILITY_SUPPLY_HEADROOM = 1.5;

/** Per-second consumption rates by building kind, in utility units. */
function utilityRatesFor(type: string): BuildingRates {
  switch (type) {
    case "house":
      return { electricity: 0.06, water: 0.05 };
    case "grocery":
    case "restaurant":
    case "office":
      return { electricity: 0.12, water: 0.1 };
    case "factory":
    case "warehouse":
    case "waste":
      return { electricity: 0.2, water: 0.08 };
    default:
      return { electricity: 0.08, water: 0.08 };
  }
}

// Camera→citizen distances refresh every few ticks rather than every tick:
// the bands move slowly relative to the tick rate, and recomputing every
// tick would cost more than the reduced-frequency updates save.
const ADAPTIVE_DISTANCE_REFRESH_TICKS = 5;

// --- Inter-settlement trade inputs ------------------------------------------
// Per-resident demand drains each settlement's markets continuously; seeded
// stock gives every market a starting position roughly proportional to its
// population target, so scarcity — and therefore trade — emerges as the big
// city burns through its share first. One farm feeds its settlement two food
// units per simulated second, enough to keep the farming village ahead of
// its own demand.
const FOOD_PER_RESIDENT_PER_SECOND = 0.004;
const WATER_PER_RESIDENT_PER_SECOND = 0.002;
const INITIAL_FOOD_UNITS_PER_RESIDENT = 0.4;
const INITIAL_WATER_UNITS_PER_RESIDENT = 0.35;
const FARM_FOOD_RATE_PER_SECOND = 2;
/** Merchant trucks the regional fleet holds; one per profitable corridor. */
const MERCHANT_FLEET_SIZE = 2;

export interface CreateLiveWorldOptions {
  /** Seed the city layout was generated from. */
  readonly seed: number;
  /** Number of residents to spawn. */
  readonly population: number;
}

/**
 * One assembled, running city world shared by the views: generated layout,
 * navigation graph, entities, resident population, simulation clock, and the
 * traffic/vehicle/transit systems — plus the full tick step that advances
 * them together. Headless: no three.js, no DOM. View-specific inputs the
 * tick needs (hour of day, camera position) arrive as `stepTick` arguments,
 * so the assembly never depends on renderer state.
 */
export interface LiveWorld {
  /** The seeded scale city: layout, nav graph, building and citizen entities. */
  readonly scaleWorld: ScaleCityWorld;
  /** Steps every citizen along its walked routes with distance-band gating. */
  readonly populationSim: PopulationSim;
  /** Fixed-tick clock; ticks fire only while the consuming view advances it. */
  readonly clock: FixedTickClock;
  /** Delivery and waste shuttles driving the road network. */
  readonly vehicleSystem: VehicleSystem;
  /**
   * Inter-settlement markets, profit-gated merchant dispatch, and the
   * recorded trade log; inert in worlds with fewer than two settlements.
   */
  readonly tradeSystem: TradeSystem;
  /** Buses looping the transit route between the city's transport stops. */
  readonly transitSystem: TransitSystem;
  /**
   * Scheduled trains over the settlement stations: rail lines bent around
   * impassable terrain, headway-spaced departures, and capacity-limited
   * boarding. Inert in worlds without generated station placements.
   */
  readonly railSystem: RailSystem;
  /** Per-segment congestion; the traffic overlay reads its segment states. */
  readonly trafficSystem: TrafficSystem;
  /** Per-building waste storage containers registered for the city. */
  readonly wasteStorageSystem: WasteStorageSystem;
  /** Per-district cleanliness driven by the waste storage state. */
  readonly cleanlinessSystem: CleanlinessSystem;
  /** Electricity and water supply across the registered buildings. */
  readonly utilityNetwork: UtilityNetwork;
  /** Simulated seconds between two ticks. */
  readonly tickSeconds: number;
  /**
   * Seconds elapsed since the last simulation tick; drives the render-side
   * interpolation of vehicle meshes between tick positions.
   */
  readonly secondsSinceTick: number;
  /** Records frame time already scaled by the speed controls. */
  recordFrameTime(scaledSeconds: number): void;
  /**
   * Runs one full simulation tick in order: adaptive distance refresh,
   * citizen stepping with needs accumulation and the daily-rhythm schedule
   * fed the current hour, traffic hour feed, vehicle advance with arrival
   * turnaround, merchant arrival settlement and profit-gated dispatch, then
   * transit and rail advance and the cleanliness and utility systems whose
   * state the simulation overlays read. Callers register this on the
   * clock.
   */
  stepTick(tick: number, hourOfDay: number, cameraPosition: Position): void;
}

/**
 * Assembles the live world deterministically from the seed: the generated
 * city and population, the distance-banded update policy, the fixed-tick
 * clock, and the traffic, vehicle, and transit systems wired to drive them.
 */
export function createLiveWorld(options: CreateLiveWorldOptions): LiveWorld {
  // One seeded city: generated layout, navigation graph, building entities
  // and the resident population, assembled deterministically from the seed.
  const scaleWorld = createScaleCityWorld({
    seed: options.seed,
    population: options.population,
  });

  // Distance-banded update cadence: citizens far from the camera simulate at
  // a reduced tick frequency while their deferred seconds flush together on
  // due ticks, so slowing never silently drops simulated time.
  const adaptiveDetail = new AdaptiveUpdatePolicy();
  const populationSim = new PopulationSim(scaleWorld, {
    updateGate: (citizenId, tick) => adaptiveDetail.shouldRun(citizenId, tick),
    walkSpeed: CITY_WALK_SPEED,
  });

  // Simulation clock at the documented time model's tick rate; every tick
  // steps the whole population LIVE_TICK_SECONDS of simulated time along
  // its walked routes.
  const tickRate = makeTickRate(TICK_RATE_HZ);
  const clock = new FixedTickClock(tickRate);
  const tickSeconds = LIVE_TICK_SECONDS;

  // Vehicles drive the road network toward delivery and waste destinations.
  // Traffic congestion slows them on crowded segments, and rush-hour windows
  // around the work day add commuter demand. Each shuttle runs between two
  // endpoints of the road network so its motion stays continuous.
  const trafficSystem = new TrafficSystem(scaleWorld.navGraph);
  const vehicleSystem = new VehicleSystem(scaleWorld.navGraph, {
    traffic: trafficSystem,
  });
  const transitSystem = new TransitSystem(scaleWorld.navGraph);
  const roadEndpoints = scaleWorld.navGraph.nodes.filter(
    (node) => node.kind === "road"
  );
  const endpointA = roadEndpoints[0];
  const endpointB = roadEndpoints[roadEndpoints.length - 1];

  vehicleSystem.registerVehicle("vehicle-delivery", "delivery", {
    start: endpointA.position,
    destination: endpointB.position,
    speed: VEHICLE_SPEED,
  });
  vehicleSystem.registerVehicle("vehicle-waste", "waste", {
    start: endpointB.position,
    destination: endpointA.position,
    speed: VEHICLE_SPEED,
  });

  // The endpoint each shuttle turns around at when it arrives; flipped on
  // every arrival so the vehicles keep moving.
  const vehicleTargets = new Map<string, Position>([
    ["vehicle-delivery", endpointB.position],
    ["vehicle-waste", endpointA.position],
  ]);

  const settlements = scaleWorld.city.settlements ?? [];
  const settlementLinks = buildSettlementLinks(scaleWorld.city);

  // Inter-settlement trade: one market per settlement seeded with demand
  // proportional to its population target, farm placements feeding their
  // settlement's food supply, and a merchant fleet registered up front so
  // the live view renders the trucks. Worlds without two or more settlements
  // leave the system inert: no markets, no candidates, no dispatches.
  const tradeSystem = new TradeSystem({
    vehicleSystem,
    links: settlementLinks,
    maxMerchants: MERCHANT_FLEET_SIZE,
  });
  if (settlements.length >= 2) {
    for (const settlement of settlements) {
      tradeSystem.registerSettlement(settlement.id, {
        position: {
          x: (settlement.bounds.minX + settlement.bounds.maxX) / 2,
          y: 0,
          z: (settlement.bounds.minZ + settlement.bounds.maxZ) / 2,
        },
        populationTarget: settlement.populationTarget,
      });
      tradeSystem.setDemandRate(
        settlement.id,
        FOOD,
        settlement.populationTarget * FOOD_PER_RESIDENT_PER_SECOND
      );
      tradeSystem.setDemandRate(
        settlement.id,
        WATER,
        settlement.populationTarget * WATER_PER_RESIDENT_PER_SECOND
      );
      tradeSystem.seedStock(
        settlement.id,
        FOOD,
        settlement.populationTarget * INITIAL_FOOD_UNITS_PER_RESIDENT
      );
      tradeSystem.seedStock(
        settlement.id,
        WATER,
        settlement.populationTarget * INITIAL_WATER_UNITS_PER_RESIDENT
      );
    }
    // Farms plant food into the market of the settlement whose districts
    // contain them — the region's surplus side.
    for (const placement of scaleWorld.city.buildings) {
      if (placement.type !== "farm") {
        continue;
      }
      const home = settlements.find((settlement) =>
        settlement.districtIds.includes(placement.districtId)
      );
      if (home) {
        tradeSystem.setProductionRate(home.id, FOOD, FARM_FOOD_RATE_PER_SECOND);
      }
    }
    tradeSystem.registerFleet();
  }

  // Public transportation: two generated transport facilities become the
  // stops of one looping bus route; citizens' transit behaviour belongs to
  // the transit system itself. Skipped silently when the city grew without
  // two transit placements to host the route.
  const transitPlacements = scaleWorld.city.buildings.filter(
    (building) => building.type === "transit"
  );
  if (transitPlacements.length >= 2) {
    const [stopA, stopB] = transitPlacements;
    transitSystem.defineStop({ id: stopA.id, position: stopA.position });
    transitSystem.defineStop({ id: stopB.id, position: stopB.position });
    transitSystem.defineRoute({
      routeId: "city",
      stopIds: [stopA.id, stopB.id],
    });
    transitSystem.registerBus("bus-1", "city", {
      speed: VEHICLE_SPEED * 1.5,
      capacity: 12,
    });
  }

  // Rail: the generated station placements anchor one line per settlement
  // link, with terrain passability bending each leg around impassable cells.
  // Two trains per line start at half-headway offsets, so departures read as
  // a regular schedule; trains shuttle the line back and forth at TRAIN_SPEED.
  // Worlds without two station placements leave the system inert.
  const railSystem = new RailSystem();
  const terrainQueries = createTerrainQueries(scaleWorld.city.terrain);
  const stationBySettlement = new Map<string, BuildingPlacement>();
  for (const placement of scaleWorld.city.buildings) {
    if (placement.type !== "station") {
      continue;
    }
    railSystem.defineStation({
      id: placement.id,
      position: placement.position,
    });
    const home = settlements.find((settlement) =>
      settlement.districtIds.includes(placement.districtId)
    );
    if (home) {
      stationBySettlement.set(home.id, placement);
    }
  }
  for (const link of settlementLinks) {
    const stationA = stationBySettlement.get(link.fromId);
    const stationB = stationBySettlement.get(link.toId);
    if (!stationA || !stationB) {
      continue;
    }
    const [legPath] = buildRailPaths([stationA.position, stationB.position], {
      isPassable: (x, z) => terrainQueries.isWalkable(x, z),
    });
    const lineId = `rail-${link.fromId}-${link.toId}`;
    railSystem.defineLine({
      lineId,
      stationIds: [stationA.id, stationB.id],
      legPaths: [legPath],
    });
    railSystem.registerTrain(`train-${lineId}-a`, lineId, {
      speed: TRAIN_SPEED,
      capacity: TRAIN_CAPACITY,
      firstDepartureAt: 0,
    });
    railSystem.registerTrain(`train-${lineId}-b`, lineId, {
      speed: TRAIN_SPEED,
      capacity: TRAIN_CAPACITY,
      firstDepartureAt: TRAIN_HEADWAY_SECONDS / 2,
    });
  }

  let secondsSinceTick = 0;

  // One storage container per generated placement; cleanliness then groups
  // those containers by the district each placement belongs to.
  const wasteStorageSystem = new WasteStorageSystem();
  for (const placement of scaleWorld.city.buildings) {
    wasteStorageSystem.registerBuildingStorage(
      placement.id,
      WASTE_CONTAINER_CAPACITY
    );
  }
  const cleanlinessSystem = new CleanlinessSystem(wasteStorageSystem);
  for (const district of scaleWorld.city.districts) {
    cleanlinessSystem.registerDistrict(
      district.id,
      scaleWorld.city.buildings
        .filter((placement) => placement.districtId === district.id)
        .map((placement) => placement.id)
    );
  }

  // Every building joins the utility network with kind-based consumption
  // rates; supply capacity is sized above total demand so the grid starts
  // operational.
  const utilityNetwork = new UtilityNetwork();
  let totalElectricityDemand = 0;
  let totalWaterDemand = 0;
  for (const placement of scaleWorld.city.buildings) {
    const rates = utilityRatesFor(placement.type);
    utilityNetwork.registerBuilding(placement.id, rates);
    totalElectricityDemand += rates.electricity;
    totalWaterDemand += rates.water;
  }
  utilityNetwork.setSupplyCapacity(
    ELECTRICITY,
    totalElectricityDemand * UTILITY_SUPPLY_HEADROOM
  );
  utilityNetwork.setSupplyCapacity(
    WATER,
    totalWaterDemand * UTILITY_SUPPLY_HEADROOM
  );

  function feedAdaptiveDistances(cameraPosition: Position): void {
    const distances = new Map<string, number>();
    for (const citizen of populationSim.citizens) {
      distances.set(
        citizen.id,
        Math.hypot(
          citizen.position.x - cameraPosition.x,
          citizen.position.y - cameraPosition.y,
          citizen.position.z - cameraPosition.z
        )
      );
    }
    adaptiveDetail.setDistances(distances);
  }

  function stepTick(
    tick: number,
    hourOfDay: number,
    cameraPosition: Position
  ): void {
    if (tick % ADAPTIVE_DISTANCE_REFRESH_TICKS === 0) {
      feedAdaptiveDistances(cameraPosition);
    }
    // Step every citizen one fixed interval — their needs accumulate with
    // it; decisions inside are staggered by the scheduler so no single tick
    // replans the whole population, the distance band decides who actually
    // runs this tick, and the current hour of day feeds the daily-rhythm
    // schedule that shapes what each decision plans.
    populationSim.step(tickSeconds, tick, hourOfDay);

    // Feed the traffic system the current hour of day so rush-hour demand
    // tracks the day/night cycle, then advance vehicle movement — which
    // records segment occupancy and slows vehicles on congested segments —
    // and re-dispatch arrivals to the far endpoint so the shuttles never
    // sit still.
    trafficSystem.setTimeOfDay(hourOfDay);
    vehicleSystem.advance(tickSeconds);
    for (const [id, target] of vehicleTargets) {
      const snapshot = vehicleSystem.vehicleOf(id);
      if (!snapshot || snapshot.state !== "arrived") {
        continue;
      }
      const next =
        target === endpointB.position ? endpointA.position : endpointB.position;
      vehicleTargets.set(id, next);
      vehicleSystem.setDestination(id, next);
    }
    // Settle merchant arrivals (selling, turning home) and dispatch idle
    // merchants onto profitable routes — right after the vehicles moved, so
    // arrivals read this tick's positions.
    tradeSystem.advance(tickSeconds);
    // Move the transit buses along their route, alight and board riders,
    // and send each arriving bus toward its next stop.
    transitSystem.advance(tickSeconds);
    // Run the scheduled trains: headway departures, arrivals alighting and
    // boarding riders up to each train's capacity.
    railSystem.advance(tickSeconds);
    // Advance the systems whose state the simulation overlays read.
    cleanlinessSystem.advance(tickSeconds);
    utilityNetwork.advance(tickSeconds);
    secondsSinceTick = 0;
  }

  return {
    scaleWorld,
    populationSim,
    clock,
    vehicleSystem,
    tradeSystem,
    transitSystem,
    railSystem,
    trafficSystem,
    wasteStorageSystem,
    cleanlinessSystem,
    utilityNetwork,
    tickSeconds,
    get secondsSinceTick() {
      return secondsSinceTick;
    },
    recordFrameTime(scaledSeconds) {
      secondsSinceTick += scaledSeconds;
    },
    stepTick,
  };
}
