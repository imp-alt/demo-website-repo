import { describe, it, expect } from "vitest";
import type { Position } from "../../src/core/types/index.js";
import {
  LogisticsSystem,
  type DeliveryRoute,
  type DeliveryVehicleState,
} from "../../src/sim/logistics/index.js";

/**
 * A one-warehouse, one-business scenario: the warehouse at the origin,
 * the business 20 units south, and one route between them.
 */
function setup(): { system: LogisticsSystem } {
  const system = new LogisticsSystem();
  system.registerWarehouse("warehouse-1", 100, { food: 50 });
  system.registerBusiness("grocery-1", {
    capacity: 40,
    resources: ["food"],
    restockThreshold: { food: 10 },
  });
  const route: DeliveryRoute = {
    routeId: "route-1",
    stops: [
      {
        buildingId: "warehouse-1",
        position: { x: 0, y: 0, z: 0 } satisfies Position,
        role: "source",
        resources: ["food"],
      },
      {
        buildingId: "grocery-1",
        position: { x: 0, y: 0, z: 20 } satisfies Position,
        role: "destination",
        resources: ["food"],
      },
    ],
  };
  system.defineRoute(route);
  system.registerVehicle("truck-1", "route-1", 10, 30);
  return { system };
}

describe("inventory replenishment + delivery routes (headless)", () => {
  it("raises a replenishment request when stock falls below the threshold", () => {
    const { system } = setup();
    system.setStock("grocery-1", "food", 12);

    expect(system.pendingRequests()).toEqual([]);

    system.consume("grocery-1", "food", 5); // 7 left, below the threshold of 10.

    expect(system.pendingRequests()).toEqual([
      { businessId: "grocery-1", resource: "food" },
    ]);
  });

  it("dispatches a delivery that travels the route and replenishes stock", () => {
    const { system } = setup();
    system.setStock("grocery-1", "food", 4);

    // The first advance dispatches truck-1: it loads 30 food at the
    // warehouse (its full capacity) and starts traveling.
    system.advance(0);
    const afterDispatch = system.vehicleOf("truck-1");
    expect(afterDispatch?.state).toBe("traveling");
    expect(afterDispatch?.cargo.food).toBe(30);
    expect(system.stockOf("warehouse-1")?.stock.food).toBe(20);

    // 20 units away at speed 10: two seconds to arrive.
    system.advance(2);
    const arrived = system.vehicleOf("truck-1");
    expect(arrived?.state).toBe("idle");
    expect(arrived?.position).toEqual({ x: 0, y: 0, z: 20 });
    expect(arrived?.cargo).toEqual({});

    // The delivery replenished the business and closed the request.
    expect(system.stockOf("grocery-1")?.stock.food).toBe(34);
    expect(system.pendingRequests()).toEqual([]);
    expect(system.shortageOf("grocery-1")).toEqual({
      businessId: "grocery-1",
      short: false,
      causedBy: null,
    });
  });

  it("moves the vehicle along the route legs as time advances", () => {
    const { system } = setup();
    system.setStock("grocery-1", "food", 4);

    system.advance(1); // Dispatch + 10 units traveled: halfway.
    const halfway: DeliveryVehicleState | null = system.vehicleOf("truck-1");
    expect(halfway?.position).toEqual({ x: 0, y: 0, z: 10 });
    expect(halfway?.stopIndex).toBe(0);

    system.advance(0.5); // 5 more units: three quarters of the way.
    expect(system.vehicleOf("truck-1")?.position).toEqual({
      x: 0,
      y: 0,
      z: 15,
    });

    system.advance(1); // The last 5 units: arrives at the business.
    const arrived = system.vehicleOf("truck-1");
    expect(arrived?.position).toEqual({ x: 0, y: 0, z: 20 });
    expect(arrived?.stopIndex).toBe(1);
    expect(arrived?.state).toBe("idle");
  });

  it("visits multiple stops in order on a multi-stop route", () => {
    const system = new LogisticsSystem();
    system.registerWarehouse("warehouse-1", 100, { food: 50 });
    system.registerBusiness("grocery-1", {
      capacity: 40,
      resources: ["food"],
    });
    system.registerBusiness("restaurant-1", {
      capacity: 40,
      resources: ["food"],
    });
    const route: DeliveryRoute = {
      routeId: "loop-1",
      stops: [
        {
          buildingId: "warehouse-1",
          position: { x: 0, y: 0, z: 0 } satisfies Position,
          role: "source",
          resources: ["food"],
        },
        {
          buildingId: "grocery-1",
          position: { x: 0, y: 0, z: 10 } satisfies Position,
          role: "destination",
          resources: ["food"],
        },
        {
          buildingId: "restaurant-1",
          position: { x: 0, y: 0, z: 30 } satisfies Position,
          role: "destination",
          resources: ["food"],
        },
      ],
    };
    system.defineRoute(route);
    system.registerVehicle("truck-1", "loop-1", 10, 20);
    expect(system.listRouteIds()).toEqual(["loop-1"]);
    expect(system.listVehicleIds()).toEqual(["truck-1"]);

    system.advance(0); // Dispatch: loads 20 food, starts toward grocery-1.
    expect(system.vehicleOf("truck-1")?.cargo.food).toBe(20);

    system.advance(1); // Arrives at grocery-1 (10 units away).
    expect(system.stockOf("grocery-1")?.stock.food).toBe(20);
    expect(system.vehicleOf("truck-1")?.cargo).toEqual({});

    system.advance(2); // Travels 20 more units to restaurant-1.
    expect(system.vehicleOf("truck-1")?.position).toEqual({
      x: 0,
      y: 0,
      z: 30,
    });
    // The cargo was already given to grocery-1; restaurant-1 gets nothing.
    expect(system.stockOf("restaurant-1")?.stock.food).toBeUndefined();
  });

  it("propagates a shortage transitively to dependent businesses", () => {
    const system = new LogisticsSystem();
    system.registerBusiness("supplier-1", {
      capacity: 10,
      resources: ["food"],
    });
    system.registerBusiness("grocery-1", {
      capacity: 10,
      resources: ["food"],
    });
    system.registerBusiness("restaurant-1", {
      capacity: 10,
      resources: ["food"],
    });
    system.addDependency("grocery-1", "supplier-1");
    system.addDependency("restaurant-1", "grocery-1");

    system.setStock("supplier-1", "food", 5);
    system.setStock("grocery-1", "food", 5);
    system.setStock("restaurant-1", "food", 5);

    // An empty supplier marks it short; dependents follow transitively.
    system.consume("supplier-1", "food", 5);
    expect(system.shortageOf("supplier-1")).toEqual({
      businessId: "supplier-1",
      short: true,
      causedBy: null,
    });
    expect(system.shortageOf("grocery-1")).toEqual({
      businessId: "grocery-1",
      short: true,
      causedBy: "supplier-1",
    });
    expect(system.shortageOf("restaurant-1")).toEqual({
      businessId: "restaurant-1",
      short: true,
      causedBy: "grocery-1",
    });

    // A business with its own stock is not short while its supplier is.
    system.registerBusiness("independent-1", {
      capacity: 10,
      resources: ["food"],
    });
    system.setStock("independent-1", "food", 5);
    expect(system.shortageOf("independent-1")?.short).toBe(false);

    // Restocking the supplier clears the whole chain.
    system.setStock("supplier-1", "food", 5);
    expect(system.shortageOf("supplier-1")?.short).toBe(false);
    expect(system.shortageOf("grocery-1")?.short).toBe(false);
    expect(system.shortageOf("restaurant-1")?.short).toBe(false);
  });

  it("is cycle-safe when dependent businesses depend on each other", () => {
    const system = new LogisticsSystem();
    system.registerBusiness("a-1", { capacity: 10, resources: ["food"] });
    system.registerBusiness("b-1", { capacity: 10, resources: ["food"] });
    system.addDependency("a-1", "b-1");
    system.addDependency("b-1", "a-1");

    // Empty stock makes both short through the cycle without hanging.
    expect(system.shortageOf("a-1")).toEqual({
      businessId: "a-1",
      short: true,
      causedBy: null,
    });
    expect(system.shortageOf("b-1")?.short).toBe(true);
  });

  it("refuses invalid input without changing any state", () => {
    const { system } = setup();
    system.setStock("grocery-1", "food", 4);

    // Unknown ids, empty ids, and negative durations change nothing.
    system.advance(-1);
    system.advance(Number.NaN);
    system.advance(Number.POSITIVE_INFINITY);
    expect(system.pendingRequests()).toEqual([
      { businessId: "grocery-1", resource: "food" },
    ]);
    expect(system.vehicleOf("truck-1")?.state).toBe("idle");

    // A vehicle on an unknown route, a zero speed, a zero capacity: all refused.
    system.registerVehicle("truck-2", "route-unknown", 10, 30);
    system.registerVehicle("truck-3", "route-1", 0, 30);
    system.registerVehicle("truck-4", "route-1", 10, 0);
    expect(system.listVehicleIds()).toEqual(["truck-1"]);

    // Negative stock, negative consumption, unknown resources: refused.
    system.setStock("grocery-1", "food", -5);
    system.setStock("grocery-1", "water", 5);
    system.setStock("unknown-1", "food", 5);
    system.consume("grocery-1", "food", -1);
    system.consume("grocery-1", "water", 1);
    expect(system.stockOf("grocery-1")?.stock.food).toBe(4);

    // A malformed route and an empty id: refused.
    system.defineRoute({
      routeId: "route-bad",
      stops: [
        {
          buildingId: "warehouse-1",
          position: { x: 0, y: 0 },
          role: "source",
          resources: [],
        },
      ],
    });
    expect(system.listRouteIds()).toEqual(["route-1"]);

    // Snapshots are copies: mutating one never changes the system.
    const stock = system.stockOf("warehouse-1")!;
    (stock.stock as { food: number }).food = 999;
    expect(system.stockOf("warehouse-1")?.stock.food).toBe(50);

    // Unknown buildings and businesses read as null / empty.
    expect(system.routeOf("route-unknown")).toBeNull();
    expect(system.vehicleOf("truck-unknown")).toBeNull();
    expect(system.stockOf("unknown-1")).toBeNull();
    expect(system.shortageOf("unknown-1")).toBeNull();
  });

  it("gives identical results across differently sliced advances", () => {
    const run = (steps: number[]) => {
      const { system } = setup();
      system.setStock("grocery-1", "food", 4);
      for (const dt of steps) {
        system.advance(dt);
      }
      return {
        vehicle: system.vehicleOf("truck-1"),
        businessStock: system.stockOf("grocery-1")?.stock.food,
        warehouseStock: system.stockOf("warehouse-1")?.stock.food,
        requests: system.pendingRequests(),
      };
    };

    // 2.5 seconds of travel at speed 10 covers exactly 25 units; the
    // slices below are exact in binary floating point, so the outcomes
    // must match to the last unit and position component.
    const single = run([2.5]);
    const sliced = run([0.5, 0.5, 0.5, 0.5, 0.5]);
    expect(sliced).toEqual(single);

    // The delivery completed within the sliced run: 25 units of travel
    // reached the business 20 units away and unloaded its 30-unit cargo.
    expect(single.businessStock).toBe(34);
    expect(single.warehouseStock).toBe(20);
    expect(single.requests).toEqual([]);
    expect(single.vehicle?.position).toEqual({ x: 0, y: 0, z: 20 });
  });
});
