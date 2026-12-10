import type { Position } from "../../core/types/index.js";
import type { NavGraph } from "../../nav/types.js";
import { VehicleSystem } from "../vehicles/vehicles.js";
import type {
  TransitBusOptions,
  TransitBusSnapshot,
  TransitRoute,
  TransitRideState,
  TransitStop,
  TransitTripChoice,
} from "./transit-types.js";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPosition(value: unknown): value is Position {
  return (
    typeof value === "object" &&
    value !== null &&
    isFiniteNumber((value as Position).x) &&
    isFiniteNumber((value as Position).y) &&
    isFiniteNumber((value as Position).z)
  );
}

/** One defined stop, with a copied position the caller cannot mutate. */
interface StopRecord {
  readonly id: string;
  position: Position;
}

/** One defined route, with its ordered stop ids. */
interface RouteRecord {
  readonly routeId: string;
  readonly stopIds: readonly string[];
}

/** One registered bus and its boarding state. */
interface BusRecord {
  readonly id: string;
  readonly routeId: string;
  readonly speed: number;
  readonly capacity: number;
  /** Index into the route's stops of the stop the bus heads toward. */
  targetStopIndex: number;
  /** Citizens aboard, in boarding order. */
  passengers: string[];
}

/** One citizen's trip record; `busId` tracks which bus carries a rider. */
interface RideRecord {
  readonly citizenId: string;
  readonly routeId: string;
  readonly originStopId: string;
  readonly destinationStopId: string;
  phase: TransitRideState["phase"];
  position: Position;
  busId: string | null;
}

/**
 * Public transportation: stops derived from the M1.17 transport
 * facilities, routes over those stops, and buses looping their route on
 * the road network. Movement rides on `src/sim/vehicles` — a bus is a
 * transit-purpose vehicle re-targeted to the next stop on every arrival,
 * so buses drive road-kind edges only and keep the render-side
 * interpolation contract.
 *
 * A citizen chooses transit through `requestTrip`: transit is chosen
 * only when a single route serves both the origin and the destination
 * stop; otherwise the call is refused with a user-visible reason and no
 * state changes. Chosen citizens wait at the origin stop, board a bus
 * when it arrives, ride along with it, and alight at the destination
 * stop. The first lap starts immediately: a bus begins its run at the
 * route's first stop and serves it there before departing.
 *
 * Deep scheduling is excluded: buses circulate continuously without
 * timetables, headways, or dwell times, and facility service windows
 * stay signage data.
 *
 * Every snapshot method returns fresh read-only copies. Invalid inputs
 * — an empty id, a malformed position or route, an unknown stop or
 * route, a duplicate stop or bus id, a non-positive speed or
 * non-integer capacity, a negative duration — are refused without
 * changing any state.
 */
export class TransitSystem {
  private readonly vehicles: VehicleSystem;
  private readonly stops = new Map<string, StopRecord>();
  private readonly routes = new Map<string, RouteRecord>();
  private readonly buses = new Map<string, BusRecord>();
  private readonly rides = new Map<string, RideRecord>();

  constructor(graph: NavGraph) {
    this.vehicles = new VehicleSystem(graph);
  }

  /**
   * Defines `stop`. Duplicate ids are refused — the first definition
   * wins — and malformed stops change nothing.
   */
  defineStop(stop: TransitStop): void {
    if (!stop || !isNonEmptyString(stop.id) || !isPosition(stop.position)) {
      return;
    }
    if (this.stops.has(stop.id)) {
      return;
    }
    this.stops.set(stop.id, {
      id: stop.id,
      position: { ...stop.position },
    });
  }

  /**
   * Defines `route`, an ordered list of at least two stops that must all
   * be defined. Redefining a route id replaces the previous definition;
   * invalid routes change nothing.
   */
  defineRoute(route: TransitRoute): void {
    if (!route || !isNonEmptyString(route.routeId)) {
      return;
    }
    if (!Array.isArray(route.stopIds) || route.stopIds.length < 2) {
      return;
    }
    for (const stopId of route.stopIds) {
      if (!isNonEmptyString(stopId) || !this.stops.has(stopId)) {
        return;
      }
    }
    this.routes.set(route.routeId, {
      routeId: route.routeId,
      stopIds: [...route.stopIds],
    });
  }

  /**
   * Registers `busId` to loop `routeId` at `speed` units per simulated
   * second with room for `capacity` riders. The bus starts at the
   * route's first stop and serves it before departing; waiting citizens
   * whose trip originates there board immediately. Invalid arguments,
   * an unknown route, and duplicate bus ids are refused without
   * changing any state.
   */
  registerBus(
    busId: string,
    routeId: string,
    options: TransitBusOptions
  ): void {
    if (!isNonEmptyString(busId) || this.buses.has(busId)) {
      return;
    }
    const route = this.routes.get(routeId);
    if (!route) {
      return;
    }
    if (!options || !isFiniteNumber(options.speed) || options.speed <= 0) {
      return;
    }
    if (
      !isFiniteNumber(options.capacity) ||
      !Number.isInteger(options.capacity) ||
      options.capacity <= 0
    ) {
      return;
    }

    const firstStop = this.stops.get(route.stopIds[0])!;
    const secondStop = this.stops.get(route.stopIds[1])!;
    this.vehicles.registerVehicle(busId, "transit", {
      start: firstStop.position,
      destination: secondStop.position,
      speed: options.speed,
    });
    // Without any road node the vehicle layer refuses registration;
    // keep the bus maps untouched so the refusal stays observable.
    if (!this.vehicles.vehicleOf(busId)) {
      return;
    }

    const bus: BusRecord = {
      id: busId,
      routeId,
      speed: options.speed,
      capacity: options.capacity,
      targetStopIndex: 1,
      passengers: [],
    };
    this.buses.set(busId, bus);
    this.serviceStop(bus, 0);
  }

  /**
   * Asks whether transit serves a trip from `originStopId` to
   * `destinationStopId` for `citizenId`. Transit is chosen when one
   * route serves both stops; the citizen then waits at the origin stop
   * until a bus of that route arrives. Any other outcome is refused
   * with a user-visible reason and leaves every record untouched.
   */
  requestTrip(
    citizenId: string,
    originStopId: string,
    destinationStopId: string
  ): TransitTripChoice {
    if (!isNonEmptyString(citizenId)) {
      return {
        chosen: false,
        routeId: null,
        reason: "citizen id must be a non-empty string",
      };
    }
    if (
      !isNonEmptyString(originStopId) ||
      !this.stops.has(originStopId) ||
      !isNonEmptyString(destinationStopId) ||
      !this.stops.has(destinationStopId)
    ) {
      return {
        chosen: false,
        routeId: null,
        reason: "unknown stop",
      };
    }
    if (originStopId === destinationStopId) {
      return {
        chosen: false,
        routeId: null,
        reason: "origin and destination stops must differ",
      };
    }
    const existing = this.rides.get(citizenId);
    if (existing && existing.phase !== "completed") {
      return {
        chosen: false,
        routeId: null,
        reason: "citizen already has a transit trip in progress",
      };
    }

    let chosenRouteId: string | null = null;
    for (const [routeId, route] of this.routes) {
      if (
        route.stopIds.includes(originStopId) &&
        route.stopIds.includes(destinationStopId)
      ) {
        chosenRouteId = routeId;
        break;
      }
    }
    if (!chosenRouteId) {
      return {
        chosen: false,
        routeId: null,
        reason: "no route serves both stops",
      };
    }

    this.rides.set(citizenId, {
      citizenId,
      routeId: chosenRouteId,
      originStopId,
      destinationStopId,
      phase: "waiting",
      position: { ...this.stops.get(originStopId)!.position },
      busId: null,
    });
    return { chosen: true, routeId: chosenRouteId, reason: null };
  }

  /**
   * Advances the simulation by `dtSeconds`: buses move along their road
   * paths, every arriving bus alights and boards riders, and departs for
   * the next stop on its route (wrapping around after the last), then
   * riding citizens' positions follow their bus. A negative or non-finite
   * duration changes nothing.
   */
  advance(dtSeconds: number): void {
    if (!isFiniteNumber(dtSeconds) || dtSeconds < 0) {
      return;
    }

    this.vehicles.advance(dtSeconds);

    for (const bus of this.buses.values()) {
      const snapshot = this.vehicles.vehicleOf(bus.id);
      if (!snapshot || snapshot.state !== "arrived") {
        continue;
      }
      const route = this.routes.get(bus.routeId)!;
      this.serviceStop(bus, bus.targetStopIndex);
      const nextIndex = (bus.targetStopIndex + 1) % route.stopIds.length;
      bus.targetStopIndex = nextIndex;
      // An unreachable next stop leaves the bus in the observable
      // `no-path` state at this stop; nothing here retries silently.
      this.vehicles.setDestination(
        bus.id,
        this.stops.get(route.stopIds[nextIndex])!.position
      );
    }

    for (const ride of this.rides.values()) {
      if (ride.phase !== "riding" || ride.busId === null) {
        continue;
      }
      const snapshot = this.vehicles.vehicleOf(ride.busId);
      if (snapshot) {
        ride.position = { ...snapshot.position };
      }
    }
  }

  /**
   * The render-side position of a bus blended between tick positions at
   * `alpha`, delegating to the vehicle layer's interpolation contract.
   * Returns null for an unknown bus or a non-finite alpha.
   */
  renderPosition(busId: string, alpha: number): Position | null {
    return this.vehicles.renderPosition(busId, alpha);
  }

  /** A read-only snapshot of `stopId`, or null when the stop is unknown. */
  stopOf(stopId: string): TransitStop | null {
    if (!isNonEmptyString(stopId)) {
      return null;
    }
    const stop = this.stops.get(stopId);
    if (!stop) {
      return null;
    }
    return { id: stop.id, position: { ...stop.position } };
  }

  /** The IDs of every defined stop, in first-seen order. */
  listStopIds(): readonly string[] {
    return [...this.stops.keys()];
  }

  /** A read-only snapshot of `routeId`, or null when undefined. */
  routeOf(routeId: string): TransitRoute | null {
    const route = this.routes.get(routeId);
    if (!route) {
      return null;
    }
    return { routeId: route.routeId, stopIds: [...route.stopIds] };
  }

  /** The IDs of every defined route, in first-seen order. */
  listRouteIds(): readonly string[] {
    return [...this.routes.keys()];
  }

  /** A read-only snapshot of `busId`, or null when not registered. */
  busOf(busId: string): TransitBusSnapshot | null {
    const bus = this.buses.get(busId);
    if (!bus) {
      return null;
    }
    const route = this.routes.get(bus.routeId);
    const snapshot = this.vehicles.vehicleOf(bus.id);
    if (!route || !snapshot) {
      return null;
    }
    return {
      id: bus.id,
      routeId: bus.routeId,
      targetStopId: route.stopIds[bus.targetStopIndex],
      speed: bus.speed,
      capacity: bus.capacity,
      passengerIds: [...bus.passengers],
      position: { ...snapshot.position },
      previousPosition: { ...snapshot.previousPosition },
      state: snapshot.state,
    };
  }

  /** The IDs of every registered bus, in first-seen order. */
  listBusIds(): readonly string[] {
    return [...this.buses.keys()];
  }

  /** A read-only snapshot of `citizenId`'s latest trip, or null. */
  rideOf(citizenId: string): TransitRideState | null {
    const ride = this.rides.get(citizenId);
    if (!ride) {
      return null;
    }
    return {
      citizenId: ride.citizenId,
      routeId: ride.routeId,
      originStopId: ride.originStopId,
      destinationStopId: ride.destinationStopId,
      phase: ride.phase,
      position: { ...ride.position },
    };
  }

  /** The IDs of every citizen with a trip record, in first-seen order. */
  listRideCitizenIds(): readonly string[] {
    return [...this.rides.keys()];
  }

  /**
   * Serves the stop at `stopIndex` for `bus`: alights every rider whose
   * destination is that stop, then boards waiting citizens whose trip
   * rides this route and originates there, up to the bus's capacity.
   */
  private serviceStop(bus: BusRecord, stopIndex: number): void {
    const route = this.routes.get(bus.routeId)!;
    const stopId = route.stopIds[stopIndex];
    const stop = this.stops.get(stopId)!;

    bus.passengers = bus.passengers.filter((citizenId) => {
      const ride = this.rides.get(citizenId);
      if (ride && ride.destinationStopId === stopId) {
        ride.phase = "completed";
        ride.position = { ...stop.position };
        ride.busId = null;
        return false;
      }
      return true;
    });

    for (const ride of this.rides.values()) {
      if (bus.passengers.length >= bus.capacity) {
        break;
      }
      if (ride.phase !== "waiting") {
        continue;
      }
      if (ride.routeId !== bus.routeId || ride.originStopId !== stopId) {
        continue;
      }
      ride.phase = "riding";
      ride.busId = bus.id;
      const busSnapshot = this.vehicles.vehicleOf(bus.id);
      ride.position = { ...(busSnapshot?.position ?? stop.position) };
      bus.passengers.push(ride.citizenId);
    }
  }
}
