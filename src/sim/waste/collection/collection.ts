import type { Position } from "../../../core/types/index.js";
import type { WasteStorageSystem } from "../storage/index.js";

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

function distance(a: Position, b: Position): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * What a stop on a collection route serves: a waste container the truck
 * collects from, or a processing facility it delivers to.
 */
export type CollectionStopRole = "collection" | "processing";

/** One stop on a collection route. */
export interface CollectionRouteStop {
  /**
   * The target this stop serves: a waste container id (building storage
   * or public bin) at a collection stop, a processing facility id at a
   * processing stop.
   */
  readonly targetId: string;
  /** Where the stop sits in the world. */
  readonly position: Position;
  /** A collection stop withdraws waste; a processing stop receives it. */
  readonly role: CollectionStopRole;
}

/** A collection route: an ordered list of stops a truck travels in order. */
export interface CollectionRoute {
  /** The route's identifier. */
  readonly routeId: string;
  /** The stops in travel order. */
  readonly stops: readonly CollectionRouteStop[];
}

/** A collection truck's state, as a read-only snapshot. */
export interface CollectionVehicleState {
  /** The truck's identifier. */
  readonly vehicleId: string;
  /** The route the truck travels. */
  readonly routeId: string;
  /** Travel speed in world units per simulated second. */
  readonly speed: number;
  /** The truck's current position. */
  readonly position: Position;
  /** Waste units currently aboard. */
  readonly cargo: number;
  /** Maximum waste units the truck can carry. */
  readonly capacity: number;
  /** Index of the stop the truck is at (or heading from). */
  readonly stopIndex: number;
  /** Whether the truck is currently traveling its route. */
  readonly state: "idle" | "traveling";
}

/**
 * A processing facility's state, as a read-only snapshot. `stored` is
 * the waste the facility holds now, never above its capacity and
 * shrinking as the processing module in `src/sim/waste/processing`
 * consumes it; `received` counts every unit ever delivered to it.
 */
export interface ProcessingFacilityState {
  /** The facility's identifier. */
  readonly facilityId: string;
  /** Maximum units the facility can hold. */
  readonly capacity: number;
  /** Waste units currently stored, never above `capacity`. */
  readonly stored: number;
  /** Cumulative units received across every delivery. */
  readonly received: number;
}

interface ProcessingFacility {
  readonly capacity: number;
  stored: number;
  received: number;
}

interface Truck {
  readonly vehicleId: string;
  readonly routeId: string;
  readonly speed: number;
  readonly capacity: number;
  cargo: number;
  position: Position;
  stopIndex: number;
  /** Distance left to the next stop; 0 while idle at a stop. */
  legRemaining: number;
  state: "idle" | "traveling";
}

/**
 * Waste collection vehicles: collection routes, the trucks that travel
 * them, and processing facilities that receive the delivered waste.
 *
 * The module owns the state; the caller drives it. The waste itself
 * lives in the `WasteStorageSystem` the module is constructed with:
 * collection withdraws from that storage and never invents waste, so
 * every unit delivered was first removed from a container. A
 * facility's buffer lives here; consuming it over time belongs to the
 * processing module in `src/sim/waste/processing`, which drains it
 * through the bounded facility withdrawal below.
 *
 * A collection route is an ordered list of stops naming waste containers
 * to collect from and processing facilities to deliver to; a truck is
 * registered to travel a route at a speed with a cargo capacity.
 * `advance(dtSeconds)` dispatches every idle truck whose route serves a
 * container that actually holds waste, then moves each traveling truck
 * `speed × dtSeconds` along its route legs. At a collection stop the
 * truck withdraws waste from the container — bounded by the amount
 * stored and the truck's remaining capacity — and at a processing stop
 * it unloads into the facility, bounded by the facility's capacity; any
 * excess stays aboard the truck, visible, never silently lost.
 *
 * Suspension is the fleet-wide stop lever: while suspended, `advance`
 * changes nothing — no dispatch and no movement — so every truck keeps
 * its position, stop index, and cargo exactly as they were until
 * `resume` lets collection continue from that frozen state.
 *
 * Invalid inputs — an empty or unknown id, a negative or non-finite
 * duration, speed, or capacity, a malformed position, an unknown stop
 * role — are refused without changing any state.
 */
export class WasteCollectionSystem {
  private readonly storage: WasteStorageSystem;
  private readonly facilities = new Map<string, ProcessingFacility>();
  private readonly routes = new Map<string, CollectionRoute>();
  private readonly vehicles = new Map<string, Truck>();
  private suspended = false;

  constructor(storage: WasteStorageSystem) {
    this.storage = storage;
  }

  /**
   * Registers the processing facility identified by `facilityId` with a
   * capacity of `capacity` whole units. A facility id keeps the ledger
   * it was first created with: re-registering an existing facility
   * changes nothing. Every invalid argument is refused without changing
   * any state.
   */
  registerProcessingFacility(facilityId: string, capacity: number): void {
    if (!isNonEmptyString(facilityId)) {
      return;
    }
    if (!isFiniteNumber(capacity) || capacity <= 0) {
      return;
    }
    if (this.facilities.has(facilityId)) {
      return;
    }
    this.facilities.set(facilityId, { capacity, stored: 0, received: 0 });
  }

  /**
   * Defines `route`, an ordered list of stops. Every stop names a
   * target and sits at a finite position, and its role is a collection
   * or a processing stop. Whether a stop's target exists is not checked
   * here — a dispatch only happens for routes that serve a container
   * holding waste, and stops at unknown targets are simply skipped by
   * trucks.
   */
  defineRoute(route: CollectionRoute): void {
    if (!route || !isNonEmptyString(route.routeId)) {
      return;
    }
    if (!Array.isArray(route.stops) || route.stops.length === 0) {
      return;
    }
    for (const stop of route.stops) {
      if (
        !stop ||
        !isNonEmptyString(stop.targetId) ||
        !isPosition(stop.position)
      ) {
        return;
      }
      if (stop.role !== "collection" && stop.role !== "processing") {
        return;
      }
    }
    this.routes.set(route.routeId, {
      routeId: route.routeId,
      stops: route.stops.map((stop) => ({
        targetId: stop.targetId,
        position: { ...stop.position },
        role: stop.role,
      })),
    });
  }

  /**
   * Registers `vehicleId` to travel `routeId` at `speed` units per
   * simulated second with a cargo capacity of `capacity` units. The
   * route must already be defined. Every invalid argument is refused
   * without changing any state.
   */
  registerVehicle(
    vehicleId: string,
    routeId: string,
    speed: number,
    capacity: number
  ): void {
    if (!isNonEmptyString(vehicleId) || !isNonEmptyString(routeId)) {
      return;
    }
    if (!this.routes.has(routeId)) {
      return;
    }
    if (!isFiniteNumber(speed) || speed <= 0) {
      return;
    }
    if (!isFiniteNumber(capacity) || capacity <= 0) {
      return;
    }
    const route = this.routes.get(routeId)!;
    this.vehicles.set(vehicleId, {
      vehicleId,
      routeId,
      speed,
      capacity,
      cargo: 0,
      position: { ...route.stops[0].position },
      stopIndex: 0,
      legRemaining: 0,
      state: "idle",
    });
  }

  /**
   * Suspends collection: `advance` changes nothing while suspended — no
   * dispatch and no movement — so every truck freezes where it stands
   * with its position, stop index, and cargo preserved. Suspending an
   * already-suspended system is a no-op.
   */
  suspend(): void {
    this.suspended = true;
  }

  /**
   * Lifts a suspension: trucks continue from their frozen state and
   * `advance` behaves normally again. Resuming a system that is not
   * suspended is a no-op.
   */
  resume(): void {
    this.suspended = false;
  }

  /** True while collection is suspended; false in normal operation. */
  isSuspended(): boolean {
    return this.suspended;
  }

  /**
   * Advances every traveling truck by `dtSeconds` of simulated time:
   * each truck moves `speed × dtSeconds` along its route legs, collects
   * at the collection stops it reaches, and unloads at the processing
   * stops it reaches. Before moving, every idle truck whose route
   * serves a container that currently holds waste is dispatched.
   * While suspended, `advance` changes nothing at all. A negative or
   * non-finite duration is refused without changing any
   * state; a zero duration dispatches but moves nothing.
   */
  advance(dtSeconds: number): void {
    if (!isFiniteNumber(dtSeconds) || dtSeconds < 0) {
      return;
    }
    // The suspension gate: a suspended fleet collects nothing, so
    // positions, stop indices, and cargo stay exactly as they froze.
    if (this.suspended) {
      return;
    }
    this.dispatchTrucks();
    for (const truck of this.vehicles.values()) {
      if (truck.state !== "traveling") {
        continue;
      }
      this.moveTruck(truck, truck.speed * dtSeconds);
    }
  }

  /**
   * A read-only snapshot of `routeId`, or null when the route is not
   * defined.
   */
  routeOf(routeId: string): CollectionRoute | null {
    const route = this.routes.get(routeId);
    if (!route) {
      return null;
    }
    return {
      routeId: route.routeId,
      stops: route.stops.map((stop) => ({
        targetId: stop.targetId,
        position: { ...stop.position },
        role: stop.role,
      })),
    };
  }

  /**
   * A read-only snapshot of `vehicleId`'s state, or null when the
   * vehicle is not registered.
   */
  vehicleOf(vehicleId: string): CollectionVehicleState | null {
    const truck = this.vehicles.get(vehicleId);
    if (!truck) {
      return null;
    }
    return {
      vehicleId: truck.vehicleId,
      routeId: truck.routeId,
      speed: truck.speed,
      position: { ...truck.position },
      cargo: truck.cargo,
      capacity: truck.capacity,
      stopIndex: truck.stopIndex,
      state: truck.state,
    };
  }

  /**
   * A read-only snapshot of the processing facility identified by
   * `facilityId`, or null when no facility with that id is registered.
   */
  processingOf(facilityId: string): ProcessingFacilityState | null {
    const facility = this.facilities.get(facilityId);
    if (!facility) {
      return null;
    }
    return {
      facilityId,
      capacity: facility.capacity,
      stored: facility.stored,
      received: facility.received,
    };
  }

  /** The IDs of every defined route, in first-seen order. */
  listRouteIds(): readonly string[] {
    return [...this.routes.keys()];
  }

  /** The IDs of every registered vehicle, in first-seen order. */
  listVehicleIds(): readonly string[] {
    return [...this.vehicles.keys()];
  }

  /**
   * The IDs of every registered processing facility, in first-seen
   * order.
   */
  listProcessingFacilityIds(): readonly string[] {
    return [...this.facilities.keys()];
  }

  /**
   * Removes up to `units` whole waste units from the buffer of the
   * facility identified by `facilityId`, bounded by the amount
   * actually stored. Returns the units removed — 0 when the facility
   * buffer is empty — or null when the facility is unknown or the
   * amount is zero, negative, or non-finite: a refused withdrawal
   * changes no state. Draining the buffer over time belongs to the
   * processing module.
   */
  withdrawFromFacility(facilityId: string, units: number): number | null {
    if (!isNonEmptyString(facilityId)) {
      return null;
    }
    if (!isFiniteNumber(units) || units <= 0) {
      return null;
    }
    const facility = this.facilities.get(facilityId);
    if (!facility) {
      return null;
    }
    const removed = Math.min(units, facility.stored);
    facility.stored -= removed;
    return removed;
  }

  /**
   * Dispatches every idle truck whose route serves a container that
   * currently holds waste, in vehicle registration order. A dispatched
   * truck resets to its route's first stop, applies that stop's action
   * immediately, and travels toward the next one. Cargo already aboard
   * is kept: it stays visible until a processing stop can take it.
   */
  private dispatchTrucks(): void {
    for (const truck of this.vehicles.values()) {
      if (truck.state !== "idle") {
        continue;
      }
      if (this.routeHoldsWaste(truck.routeId)) {
        this.dispatchTruck(truck);
      }
    }
  }

  /** True when any collection stop on `routeId` names a container holding waste. */
  private routeHoldsWaste(routeId: string): boolean {
    const route = this.routes.get(routeId);
    if (!route) {
      return false;
    }
    for (const stop of route.stops) {
      if (stop.role !== "collection") {
        continue;
      }
      const container = this.containerOf(stop.targetId);
      if (container && container.total > 0) {
        return true;
      }
    }
    return false;
  }

  /** Resets `truck` to its route's first stop and applies that stop's action. */
  private dispatchTruck(truck: Truck): void {
    const route = this.routes.get(truck.routeId)!;
    truck.stopIndex = 0;
    truck.position = { ...route.stops[0].position };
    this.applyStopAction(truck, route.stops[0]);
    if (route.stops.length === 1) {
      truck.state = "idle";
      truck.legRemaining = 0;
      return;
    }
    truck.state = "traveling";
    truck.legRemaining = distance(
      route.stops[0].position,
      route.stops[1].position
    );
  }

  /**
   * Moves `truck` up to `remaining` units along its route: it travels
   * toward the next stop, and on arriving applies that stop's action and
   * continues toward the one after. Reaching the last stop leaves the
   * truck idle there.
   */
  private moveTruck(truck: Truck, remaining: number): void {
    const route = this.routes.get(truck.routeId)!;
    let budget = remaining;
    while (budget > 0 && truck.state === "traveling") {
      if (budget < truck.legRemaining) {
        const legLength = distance(
          route.stops[truck.stopIndex].position,
          route.stops[truck.stopIndex + 1].position
        );
        const from = route.stops[truck.stopIndex].position;
        const to = route.stops[truck.stopIndex + 1].position;
        const traveled = legLength - (truck.legRemaining - budget);
        const t = legLength > 0 ? traveled / legLength : 1;
        truck.position = {
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
          z: from.z + (to.z - from.z) * t,
        };
        truck.legRemaining -= budget;
        budget = 0;
        break;
      }
      budget -= truck.legRemaining;
      truck.stopIndex += 1;
      truck.position = { ...route.stops[truck.stopIndex].position };
      this.applyStopAction(truck, route.stops[truck.stopIndex]);
      if (truck.stopIndex === route.stops.length - 1) {
        truck.state = "idle";
        truck.legRemaining = 0;
        break;
      }
      truck.legRemaining = distance(
        route.stops[truck.stopIndex].position,
        route.stops[truck.stopIndex + 1].position
      );
    }
  }

  /**
   * Applies one stop's action: a collection stop withdraws waste from
   * its container (bounded by the amount stored and the truck's
   * remaining capacity), a processing stop unloads cargo into its
   * facility (bounded by the facility's capacity; the excess stays
   * aboard, never silently lost). Stops at unknown targets are skipped.
   */
  private applyStopAction(truck: Truck, stop: CollectionRouteStop): void {
    if (stop.role === "collection") {
      const container = this.containerOf(stop.targetId);
      if (!container) {
        return;
      }
      const space = truck.capacity - truck.cargo;
      if (space <= 0) {
        return;
      }
      const toCollect = Math.min(container.total, space);
      if (toCollect <= 0) {
        return;
      }
      const removed = this.storage.withdraw(stop.targetId, toCollect);
      if (removed !== null && removed > 0) {
        truck.cargo += removed;
      }
      return;
    }
    const facility = this.facilities.get(stop.targetId);
    if (!facility) {
      return;
    }
    const space = facility.capacity - facility.stored;
    if (space <= 0) {
      return;
    }
    const unloaded = Math.min(truck.cargo, space);
    facility.stored += unloaded;
    facility.received += unloaded;
    truck.cargo -= unloaded;
  }

  /**
   * The container registered under `containerId` in the storage system,
   * whichever kind it is, or null when no container with that id is
   * registered.
   */
  private containerOf(containerId: string): { readonly total: number } | null {
    return (
      this.storage.storageOf(containerId) ?? this.storage.binOf(containerId)
    );
  }
}
