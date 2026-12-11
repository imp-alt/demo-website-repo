import type { Position } from "../core/types/index.js";
import { AdaptiveUpdatePolicy } from "./adaptive/index.js";
import { FixedTickClock, makeTickRate } from "./clock/index.js";
import {
  createScaleCityWorld,
  PopulationSim,
  type ScaleCityWorld,
} from "./population.js";
import { TrafficSystem } from "./traffic/index.js";
import { TransitSystem } from "./transit/index.js";
import { VehicleSystem } from "./vehicles/index.js";

/** World units per simulated second for road-network shuttles. */
export const VEHICLE_SPEED = 6;

/** Simulation ticks per second; every tick steps the whole population. */
const TICK_RATE_HZ = 10;

// Camera→citizen distances refresh every few ticks rather than every tick:
// the bands move slowly relative to the tick rate, and recomputing every
// tick would cost more than the reduced-frequency updates save.
const ADAPTIVE_DISTANCE_REFRESH_TICKS = 5;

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
  /** Buses looping the transit route between the city's transport stops. */
  readonly transitSystem: TransitSystem;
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
   * citizen stepping, traffic hour feed, vehicle advance with arrival
   * turnaround, then transit advance. Callers register this on the clock.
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
  });

  // Simulation clock at 10 ticks per second; every tick steps the whole
  // population one fixed interval along its walked routes.
  const tickRate = makeTickRate(TICK_RATE_HZ);
  const clock = new FixedTickClock(tickRate);
  const tickSeconds = 1 / tickRate;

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

  let secondsSinceTick = 0;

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
    // Step every citizen one fixed interval; decisions inside are staggered by
    // the scheduler so no single tick replans the whole population, and the
    // distance band decides who actually runs this tick.
    populationSim.step(tickSeconds, tick);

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
    // Move the transit buses along their route, alight and board riders,
    // and send each arriving bus toward its next stop.
    transitSystem.advance(tickSeconds);
    secondsSinceTick = 0;
  }

  return {
    scaleWorld,
    populationSim,
    clock,
    vehicleSystem,
    transitSystem,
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
