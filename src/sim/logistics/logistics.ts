import type { Position, ResourceId } from "../../core/types/index.js";
import { ELECTRICITY, FOOD, WATER, WASTE } from "../../core/types/index.js";

/**
 * The resource types the simulation recognizes. Logistics only accepts
 * these ids: a resource outside the set is unknown and refused, so stock
 * amounts are always typed by a real `ResourceId`.
 */
const KNOWN_RESOURCES: ReadonlySet<string> = new Set<ResourceId>([
  FOOD,
  WATER,
  ELECTRICITY,
  WASTE,
]);

/**
 * Default restock threshold per resource when a business registers none:
 * a request opens as soon as the stock drops below it, so with the default
 * a business asks for a delivery the moment it runs out.
 */
export const DEFAULT_RESTOCK_THRESHOLD = 1;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isKnownResource(value: unknown): value is ResourceId {
  return typeof value === "string" && KNOWN_RESOURCES.has(value);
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

/** What a building is in the logistics network. */
export type BuildingKind = "warehouse" | "business";

/** One stop on a delivery route. */
export interface DeliveryRouteStop {
  /** The building this stop serves (a warehouse for a source, a business for a destination). */
  readonly buildingId: string;
  /** Where the stop sits in the world. */
  readonly position: Position;
  /** A source stop loads cargo; a destination stop unloads it. */
  readonly role: "source" | "destination";
  /**
   * The resources this stop handles. Empty at a source means every
   * resource the warehouse holds may be loaded; empty at a destination
   * is allowed and the stop still receives whatever cargo the vehicle
   * carries.
   */
  readonly resources: readonly ResourceId[];
}

/** A delivery route: an ordered list of stops a vehicle travels in order. */
export interface DeliveryRoute {
  /** The route's identifier. */
  readonly routeId: string;
  /** The stops in travel order. */
  readonly stops: readonly DeliveryRouteStop[];
}

/** A delivery vehicle's state, as a read-only snapshot. */
export interface DeliveryVehicleState {
  /** The vehicle's identifier. */
  readonly vehicleId: string;
  /** The route the vehicle travels. */
  readonly routeId: string;
  /** Travel speed in world units per simulated second. */
  readonly speed: number;
  /** The vehicle's current position. */
  readonly position: Position;
  /** Cargo currently aboard, by resource; resources with no cargo are absent. */
  readonly cargo: Readonly<Partial<Record<ResourceId, number>>>;
  /** Index of the stop the vehicle is at (or heading from). */
  readonly stopIndex: number;
  /** Whether the vehicle is currently traveling its route. */
  readonly state: "idle" | "traveling";
}

/** A building's stock, as a read-only snapshot. */
export interface StockState {
  /** The building's identifier. */
  readonly buildingId: string;
  /** Whether the building is a warehouse or a business. */
  readonly kind: BuildingKind;
  /** Maximum units the building can hold across every resource. */
  readonly capacity: number;
  /** Stored amount per resource; resources with no stock are absent. */
  readonly stock: Readonly<Partial<Record<ResourceId, number>>>;
}

/** A business's shortage state, as a read-only snapshot. */
export interface ShortageState {
  /** The business's identifier. */
  readonly businessId: string;
  /** True when the business has no stock or depends on a short business. */
  readonly short: boolean;
  /** The supplier business whose shortage caused this one, or null when the shortage is the business's own empty stock. */
  readonly causedBy: string | null;
}

/** An open replenishment request: a business is below its restock threshold for a resource. */
export interface ReplenishmentRequest {
  /** The business requesting the resource. */
  readonly businessId: string;
  /** The resource the business needs. */
  readonly resource: ResourceId;
}

/** Business registration options. */
export interface BusinessOptions {
  /** Maximum units the business can hold across every resource. */
  readonly capacity: number;
  /** The resources the business stocks; empty stock marks the business short. */
  readonly resources: readonly ResourceId[];
  /** Per-resource restock thresholds; a missing entry defaults to 1. */
  readonly restockThreshold?: Readonly<Partial<Record<ResourceId, number>>>;
}

interface Warehouse {
  readonly capacity: number;
  readonly stock: Map<ResourceId, number>;
}

interface Business {
  readonly capacity: number;
  readonly resources: readonly ResourceId[];
  readonly restockThreshold: Map<ResourceId, number>;
  readonly stock: Map<ResourceId, number>;
}

interface Vehicle {
  readonly vehicleId: string;
  readonly routeId: string;
  readonly speed: number;
  readonly capacity: number;
  readonly cargo: Map<ResourceId, number>;
  position: Position;
  stopIndex: number;
  /** Distance left to the next stop; 0 while idle at a stop. */
  legRemaining: number;
  state: "idle" | "traveling";
}

/**
 * Inventory replenishment and delivery logistics: delivery routes,
 * delivery vehicles that travel them, stock that replenishes when a
 * delivery arrives, and shortages that propagate to dependent businesses.
 *
 * The module owns the state; the caller drives it. Warehouses and
 * businesses are registered with a capacity and their stocked resources;
 * routes and vehicles are defined separately, and `advance(dtSeconds)`
 * moves every traveling vehicle along its route legs at `speed × dt`.
 * When a vehicle reaches a source stop it loads cargo from that
 * warehouse (bounded by its remaining capacity), and at a destination
 * stop it unloads and replenishes that business's stock.
 *
 * Replenishment is request-driven: while a business's stock of a tracked
 * resource sits below its restock threshold, a pending request is open.
 * Each advance dispatches the first idle vehicle whose route serves an
 * open request — a source stop at a warehouse holding the resource and a
 * destination stop at the requesting business. Shortages are derived: a
 * business whose stock of any tracked resource is zero is short, and
 * every business depending on a short business is short too,
 * transitively and cycle-safely.
 *
 * Invalid inputs — an empty or unknown id, a negative or non-finite
 * duration, amount, speed, capacity, or threshold, an unknown resource, a
 * malformed position — are refused without changing any state.
 */
export class LogisticsSystem {
  private readonly warehouses = new Map<string, Warehouse>();
  private readonly businesses = new Map<string, Business>();
  private readonly routes = new Map<string, DeliveryRoute>();
  private readonly vehicles = new Map<string, Vehicle>();
  /** Dependency edges, in insertion order: `dependentId` depends on `supplierId`. */
  private readonly dependencies: readonly {
    readonly dependentId: string;
    readonly supplierId: string;
  }[] = [];

  /**
   * Registers `warehouseId` as a warehouse holding `capacity` units
   * across its resources, seeded with `initialStock`. Every invalid
   * argument is refused without changing any state.
   */
  registerWarehouse(
    warehouseId: string,
    capacity: number,
    initialStock: Readonly<Partial<Record<ResourceId, number>>> = {}
  ): void {
    if (!isNonEmptyString(warehouseId)) {
      return;
    }
    if (!isFiniteNumber(capacity) || capacity <= 0) {
      return;
    }
    for (const [resource, amount] of Object.entries(initialStock)) {
      if (!isKnownResource(resource) || !isFiniteNumber(amount) || amount < 0) {
        return;
      }
    }
    const stock = new Map<ResourceId, number>();
    for (const [resource, amount] of Object.entries(initialStock)) {
      stock.set(resource as ResourceId, amount as number);
    }
    this.warehouses.set(warehouseId, { capacity, stock });
  }

  /**
   * Registers `businessId` as a business that stocks `options.resources`
   * up to `options.capacity`, with per-resource restock thresholds from
   * `options.restockThreshold` (default 1 per resource). Stock starts
   * empty; seeding happens through `setStock`. Every invalid argument is
   * refused without changing any state.
   */
  registerBusiness(businessId: string, options: BusinessOptions): void {
    if (!isNonEmptyString(businessId) || !options) {
      return;
    }
    if (!isFiniteNumber(options.capacity) || options.capacity <= 0) {
      return;
    }
    if (!Array.isArray(options.resources)) {
      return;
    }
    const resources: ResourceId[] = [];
    for (const resource of options.resources) {
      if (!isKnownResource(resource)) {
        return;
      }
      resources.push(resource);
    }
    const restockThreshold = new Map<ResourceId, number>();
    if (options.restockThreshold !== undefined) {
      for (const [resource, threshold] of Object.entries(
        options.restockThreshold
      )) {
        if (!isKnownResource(resource)) {
          return;
        }
        if (!isFiniteNumber(threshold) || threshold < 0) {
          return;
        }
        restockThreshold.set(resource as ResourceId, threshold as number);
      }
    }
    this.businesses.set(businessId, {
      capacity: options.capacity,
      resources,
      restockThreshold,
      stock: new Map(),
    });
  }

  /**
   * Records that `dependentId` depends on `supplierId`'s stock: when the
   * supplier is short, the dependent is short too. Unknown or empty ids
   * are refused without changing any state.
   */
  addDependency(dependentId: string, supplierId: string): void {
    if (!this.businesses.has(dependentId) || !this.businesses.has(supplierId)) {
      return;
    }
    this.dependencies.push({ dependentId, supplierId });
  }

  /**
   * Defines `route`, an ordered list of stops. Stops must name a building
   * and sit at a finite position; source and destination roles are
   * exclusive per stop. Whether a stop's building exists is not checked
   * here — a dispatch only happens for routes that serve an open
   * request, and unserved stops are simply skipped by vehicles.
   */
  defineRoute(route: DeliveryRoute): void {
    if (!route || !isNonEmptyString(route.routeId)) {
      return;
    }
    if (!Array.isArray(route.stops) || route.stops.length === 0) {
      return;
    }
    for (const stop of route.stops) {
      if (
        !stop ||
        !isNonEmptyString(stop.buildingId) ||
        !isPosition(stop.position)
      ) {
        return;
      }
      if (stop.role !== "source" && stop.role !== "destination") {
        return;
      }
      if (!Array.isArray(stop.resources)) {
        return;
      }
      for (const resource of stop.resources) {
        if (!isKnownResource(resource)) {
          return;
        }
      }
    }
    this.routes.set(route.routeId, {
      routeId: route.routeId,
      stops: route.stops.map((stop) => ({
        buildingId: stop.buildingId,
        position: { ...stop.position },
        role: stop.role,
        resources: [...stop.resources],
      })),
    });
  }

  /**
   * Registers `vehicleId` to travel `routeId` at `speed` units per
   * simulated second with a cargo capacity of `capacity` units. The route
   * must already be defined. Every invalid argument is refused without
   * changing any state.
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
      cargo: new Map(),
      position: { ...route.stops[0].position },
      stopIndex: 0,
      legRemaining: 0,
      state: "idle",
    });
  }

  /**
   * Sets `buildingId`'s stock of `resource` to `units`, replacing any
   * previous amount. The building may be a warehouse or a business. An
   * unknown building, an unknown resource, or a negative or non-finite
   * amount is refused without changing any state.
   */
  setStock(buildingId: string, resource: ResourceId, units: number): void {
    if (!isFiniteNumber(units) || units < 0) {
      return;
    }
    const warehouse = this.warehouses.get(buildingId);
    if (warehouse) {
      if (!isKnownResource(resource)) {
        return;
      }
      warehouse.stock.set(resource, units);
      return;
    }
    const business = this.businesses.get(buildingId);
    if (!business) {
      return;
    }
    if (!isKnownResource(resource) || !business.resources.includes(resource)) {
      return;
    }
    business.stock.set(resource, units);
  }

  /**
   * Consumes `units` of `resource` at `businessId`, depleting its stock
   * but never below zero. An unknown business, an unknown or untracked
   * resource, or a negative, zero, or non-finite amount is refused
   * without changing any state.
   */
  consume(businessId: string, resource: ResourceId, units: number): void {
    const business = this.businesses.get(businessId);
    if (!business) {
      return;
    }
    if (!isKnownResource(resource) || !business.resources.includes(resource)) {
      return;
    }
    if (!isFiniteNumber(units) || units <= 0) {
      return;
    }
    const current = business.stock.get(resource) ?? 0;
    business.stock.set(resource, Math.max(0, current - units));
  }

  /**
   * Advances every traveling vehicle by `dtSeconds` of simulated time:
   * each vehicle moves `speed × dtSeconds` along its route legs, loads at
   * source stops it reaches, and unloads at destination stops it reaches.
   * Before moving, open replenishment requests dispatch the first idle
   * vehicle whose route serves them. A negative or non-finite duration is
   * refused without changing any state; a zero duration dispatches but
   * moves nothing.
   */
  advance(dtSeconds: number): void {
    if (!isFiniteNumber(dtSeconds) || dtSeconds < 0) {
      return;
    }
    this.dispatchDeliveries();
    for (const vehicle of this.vehicles.values()) {
      if (vehicle.state !== "traveling") {
        continue;
      }
      this.moveVehicle(vehicle, vehicle.speed * dtSeconds);
    }
  }

  /** A read-only snapshot of `routeId`, or null when the route is not defined. */
  routeOf(routeId: string): DeliveryRoute | null {
    const route = this.routes.get(routeId);
    if (!route) {
      return null;
    }
    return {
      routeId: route.routeId,
      stops: route.stops.map((stop) => ({
        buildingId: stop.buildingId,
        position: { ...stop.position },
        role: stop.role,
        resources: [...stop.resources],
      })),
    };
  }

  /**
   * A read-only snapshot of `vehicleId`'s state, or null when the vehicle
   * is not registered.
   */
  vehicleOf(vehicleId: string): DeliveryVehicleState | null {
    const vehicle = this.vehicles.get(vehicleId);
    if (!vehicle) {
      return null;
    }
    return {
      vehicleId: vehicle.vehicleId,
      routeId: vehicle.routeId,
      speed: vehicle.speed,
      position: { ...vehicle.position },
      cargo: this.snapshotAmounts(vehicle.cargo),
      stopIndex: vehicle.stopIndex,
      state: vehicle.state,
    };
  }

  /**
   * A read-only snapshot of `buildingId`'s stock, or null when the
   * building is neither a registered warehouse nor business.
   */
  stockOf(buildingId: string): StockState | null {
    const warehouse = this.warehouses.get(buildingId);
    if (warehouse) {
      return {
        buildingId,
        kind: "warehouse",
        capacity: warehouse.capacity,
        stock: this.snapshotAmounts(warehouse.stock),
      };
    }
    const business = this.businesses.get(buildingId);
    if (business) {
      return {
        buildingId,
        kind: "business",
        capacity: business.capacity,
        stock: this.snapshotAmounts(business.stock),
      };
    }
    return null;
  }

  /**
   * A read-only snapshot of `businessId`'s shortage, or null when the
   * business is not registered. The shortage is derived: the business is
   * short when its stock of any tracked resource is zero, or when any
   * business it depends on (directly or transitively) is short.
   */
  shortageOf(businessId: string): ShortageState | null {
    if (!this.businesses.has(businessId)) {
      return null;
    }
    const causes = this.computeShortages();
    const cause = causes.get(businessId);
    return {
      businessId,
      short: cause !== undefined,
      causedBy: cause === null || cause === undefined ? null : cause,
    };
  }

  /**
   * The open replenishment requests: one per tracked resource whose stock
   * sits below its restock threshold. A request closes as soon as a
   * delivery brings the stock back to its threshold.
   */
  pendingRequests(): readonly ReplenishmentRequest[] {
    const requests: ReplenishmentRequest[] = [];
    for (const [businessId, business] of this.businesses) {
      for (const resource of business.resources) {
        const stock = business.stock.get(resource) ?? 0;
        const threshold =
          business.restockThreshold.get(resource) ?? DEFAULT_RESTOCK_THRESHOLD;
        if (stock < threshold) {
          requests.push({ businessId, resource });
        }
      }
    }
    return requests;
  }

  /** The IDs of every defined route, in first-seen order. */
  listRouteIds(): readonly string[] {
    return [...this.routes.keys()];
  }

  /** The IDs of every registered vehicle, in first-seen order. */
  listVehicleIds(): readonly string[] {
    return [...this.vehicles.keys()];
  }

  /** The IDs of every registered business, in first-seen order. */
  listBusinessIds(): readonly string[] {
    return [...this.businesses.keys()];
  }

  /** The IDs of every registered warehouse, in first-seen order. */
  listWarehouseIds(): readonly string[] {
    return [...this.warehouses.keys()];
  }

  /**
   * Dispatches the first idle vehicle for each open request, in request
   * and vehicle registration order. A dispatched vehicle resets to its
   * route's first stop and applies that stop's action immediately, then
   * travels toward the next one.
   */
  private dispatchDeliveries(): void {
    for (const request of this.pendingRequests()) {
      for (const vehicle of this.vehicles.values()) {
        if (vehicle.state !== "idle") {
          continue;
        }
        if (this.routeServesRequest(vehicle, request)) {
          this.dispatchVehicle(vehicle);
          break;
        }
      }
    }
  }

  /**
   * True when `vehicle`'s route holds a source stop at a warehouse that
   * currently stocks `request.resource` (and the stop's resource list, if
   * any, includes it) and a destination stop at the requesting business.
   */
  private routeServesRequest(
    vehicle: Vehicle,
    request: ReplenishmentRequest
  ): boolean {
    const route = this.routes.get(vehicle.routeId);
    if (!route) {
      return false;
    }
    let hasSource = false;
    let hasDestination = false;
    for (const stop of route.stops) {
      if (stop.role === "source") {
        const warehouse = this.warehouses.get(stop.buildingId);
        if (
          warehouse &&
          (warehouse.stock.get(request.resource) ?? 0) > 0 &&
          (stop.resources.length === 0 ||
            stop.resources.includes(request.resource))
        ) {
          hasSource = true;
        }
      }
      if (
        stop.role === "destination" &&
        stop.buildingId === request.businessId
      ) {
        hasDestination = true;
      }
    }
    return hasSource && hasDestination;
  }

  /** Resets `vehicle` to its route's first stop and applies that stop's action. */
  private dispatchVehicle(vehicle: Vehicle): void {
    const route = this.routes.get(vehicle.routeId)!;
    vehicle.cargo.clear();
    vehicle.stopIndex = 0;
    vehicle.position = { ...route.stops[0].position };
    this.applyStopAction(vehicle, route.stops[0]);
    if (route.stops.length === 1) {
      vehicle.state = "idle";
      vehicle.legRemaining = 0;
      return;
    }
    vehicle.state = "traveling";
    vehicle.legRemaining = distance(
      route.stops[0].position,
      route.stops[1].position
    );
  }

  /**
   * Moves `vehicle` up to `remaining` units along its route: it travels
   * toward the next stop, and on arriving applies that stop's action and
   * continues toward the one after. Reaching the last stop leaves the
   * vehicle idle there.
   */
  private moveVehicle(vehicle: Vehicle, remaining: number): void {
    const route = this.routes.get(vehicle.routeId)!;
    let budget = remaining;
    while (budget > 0 && vehicle.state === "traveling") {
      if (budget < vehicle.legRemaining) {
        const legLength = distance(
          route.stops[vehicle.stopIndex].position,
          route.stops[vehicle.stopIndex + 1].position
        );
        const from = route.stops[vehicle.stopIndex].position;
        const to = route.stops[vehicle.stopIndex + 1].position;
        const traveled = legLength - (vehicle.legRemaining - budget);
        const t = legLength > 0 ? traveled / legLength : 1;
        vehicle.position = {
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
          z: from.z + (to.z - from.z) * t,
        };
        vehicle.legRemaining -= budget;
        budget = 0;
        break;
      }
      budget -= vehicle.legRemaining;
      vehicle.stopIndex += 1;
      vehicle.position = { ...route.stops[vehicle.stopIndex].position };
      this.applyStopAction(vehicle, route.stops[vehicle.stopIndex]);
      if (vehicle.stopIndex === route.stops.length - 1) {
        vehicle.state = "idle";
        vehicle.legRemaining = 0;
        break;
      }
      vehicle.legRemaining = distance(
        route.stops[vehicle.stopIndex].position,
        route.stops[vehicle.stopIndex + 1].position
      );
    }
  }

  /**
   * Applies one stop's action: a source loads cargo from its warehouse
   * (bounded by the vehicle's remaining capacity and the stock's
   * resource list), a destination unloads all cargo into its business
   * (bounded by the business's capacity; the excess is lost, never
   * stored later).
   */
  private applyStopAction(vehicle: Vehicle, stop: DeliveryRouteStop): void {
    if (stop.role === "source") {
      const warehouse = this.warehouses.get(stop.buildingId);
      if (!warehouse) {
        return;
      }
      let stored = 0;
      for (const amount of vehicle.cargo.values()) {
        stored += amount;
      }
      const resources =
        stop.resources.length > 0
          ? stop.resources
          : [...warehouse.stock.keys()];
      for (const resource of resources) {
        const available = warehouse.stock.get(resource) ?? 0;
        if (available <= 0) {
          continue;
        }
        const space = vehicle.capacity - stored;
        if (space <= 0) {
          break;
        }
        const loaded = Math.min(available, space);
        warehouse.stock.set(resource, available - loaded);
        vehicle.cargo.set(
          resource,
          (vehicle.cargo.get(resource) ?? 0) + loaded
        );
        stored += loaded;
      }
      return;
    }
    const business = this.businesses.get(stop.buildingId);
    if (!business) {
      return;
    }
    let stored = 0;
    for (const amount of business.stock.values()) {
      stored += amount;
    }
    for (const [resource, amount] of [...vehicle.cargo]) {
      const space = business.capacity - stored;
      if (space <= 0) {
        break;
      }
      const unloaded = Math.min(amount, space);
      business.stock.set(
        resource,
        (business.stock.get(resource) ?? 0) + unloaded
      );
      const left = amount - unloaded;
      if (left > 0) {
        vehicle.cargo.set(resource, left);
      } else {
        vehicle.cargo.delete(resource);
      }
      stored += unloaded;
    }
  }

  /**
   * Derives which businesses are short and, for each, the supplier whose
   * shortage caused it (null when the business's own stock is empty).
   * Shortage spreads along dependency edges to a fixed point; a business
   * already marked short is never re-marked, so dependency cycles are
   * safe.
   */
  private computeShortages(): Map<string, string | null> {
    const causes = new Map<string, string | null>();
    for (const [businessId, business] of this.businesses) {
      for (const resource of business.resources) {
        if ((business.stock.get(resource) ?? 0) <= 0) {
          causes.set(businessId, null);
          break;
        }
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const { dependentId, supplierId } of this.dependencies) {
        if (causes.has(supplierId) && !causes.has(dependentId)) {
          causes.set(dependentId, supplierId);
          changed = true;
        }
      }
    }
    return causes;
  }

  private snapshotAmounts(
    amounts: ReadonlyMap<ResourceId, number>
  ): Partial<Record<ResourceId, number>> {
    const snapshot: Partial<Record<ResourceId, number>> = {};
    for (const [resource, amount] of amounts) {
      snapshot[resource] = amount;
    }
    return snapshot;
  }
}
