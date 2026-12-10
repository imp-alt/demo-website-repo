import { describe, it, expect } from "vitest";
import type { NavGraph, NavNode, NavEdge } from "../../src/nav/types.js";
import { buildGraph } from "../../src/nav/builder.js";
import { TrafficSystem, roadSegmentKey } from "../../src/sim/traffic/index.js";
import { VehicleSystem } from "../../src/sim/vehicles/index.js";

const DT = 0.1;
const SPEED = 5; // World units per second → 0.5 units per tick free-flow.

/** Builds a straight two-node road chain r1 → r2, ten world units long. */
function makeRoadChain(): NavGraph {
  const nodes: NavNode[] = [
    { id: "r1", position: { x: 0, y: 0, z: 0 }, kind: "road" },
    { id: "r2", position: { x: 10, y: 0, z: 0 }, kind: "road" },
  ];
  const edges: NavEdge[] = [
    { id: "e-r1r2", from: "r1", to: "r2", kind: "road" },
  ];
  return buildGraph(nodes, edges);
}

/** The single segment key of the road-chain fixture, both directions alike. */
const CHAIN_SEGMENT = roadSegmentKey("r1", "r2");

/** Drives `system` until `id` arrives; returns the tick count, or -1. */
function driveUntilArrived(
  system: VehicleSystem,
  id: string,
  maxTicks = 400
): number {
  for (let tick = 1; tick <= maxTicks; tick++) {
    system.advance(DT);
    if (system.vehicleOf(id)?.state === "arrived") {
      return tick;
    }
  }
  return -1;
}

describe("TrafficSystem congestion metric", () => {
  it("rises monotonically with vehicle density and stays bounded below 1", () => {
    const traffic = new TrafficSystem(makeRoadChain());
    expect(traffic.setTimeOfDay(12)).toBe(true); // Midday: no rush demand.

    let previous = -1;
    for (const load of [0, 1, 2, 4, 8, 32, 100_000]) {
      const recorded = traffic.recordSegmentLoad(
        new Map([[CHAIN_SEGMENT, load]])
      );
      expect(recorded).toBe(true);

      const state = traffic.segmentState(CHAIN_SEGMENT);
      expect(state).not.toBeNull();
      expect(state!.congestion).toBeGreaterThan(previous);
      expect(state!.congestion).toBeGreaterThanOrEqual(0);
      expect(state!.congestion).toBeLessThan(1); // Bounded: never fully stuck.
      previous = state!.congestion;
    }

    // Half-saturation density: 2 vehicles on the 10-unit segment reach a
    // density equal to the saturation point, halving the metric at 0.5.
    traffic.recordSegmentLoad(new Map([[CHAIN_SEGMENT, 2]]));
    expect(traffic.segmentState(CHAIN_SEGMENT)!.congestion).toBeCloseTo(0.5);
  });

  it("keeps an empty road network inert and inspectable", () => {
    const traffic = new TrafficSystem(buildGraph([], []));
    expect(traffic.listSegmentIds()).toEqual([]);
    expect(traffic.segmentState(CHAIN_SEGMENT)).toBeNull();
    expect(traffic.speedFactorForSegment(CHAIN_SEGMENT)).toBe(1);

    const city = traffic.getCityTraffic();
    expect(city.segmentCount).toBe(0);
    expect(city.averageCongestion).toBe(0);
    expect(city.busiestSegmentId).toBeNull();
  });
});

describe("TrafficSystem rush-hour patterns", () => {
  it("shows heavier traffic during commute hours than midday", () => {
    const traffic = new TrafficSystem(makeRoadChain());

    traffic.setTimeOfDay(12);
    expect(traffic.isRushHour()).toBe(false);
    const midday = traffic.segmentState(CHAIN_SEGMENT)!;
    expect(midday.demandLoad).toBe(0);
    expect(midday.congestion).toBe(0);

    traffic.setTimeOfDay(8); // Morning commute peak around the work day.
    expect(traffic.isRushHour()).toBe(true);
    const rush = traffic.segmentState(CHAIN_SEGMENT)!;
    expect(rush.demandLoad).toBeGreaterThan(midday.demandLoad);
    expect(rush.congestion).toBeGreaterThan(midday.congestion);
    expect(rush.speedFactor).toBeLessThan(midday.speedFactor);

    const rushCity = traffic.getCityTraffic();
    expect(rushCity.isRushHour).toBe(true);
    expect(rushCity.averageCongestion).toBeGreaterThan(midday.congestion);
  });

  it("matches the off-peak baseline outside every rush window", () => {
    const traffic = new TrafficSystem(makeRoadChain());

    traffic.setTimeOfDay(12);
    const offPeak = traffic.getCityTraffic();

    // Every hour outside the commute peaks reads exactly like midday; the
    // window ends are exclusive, so 9 and 18 are already off-peak.
    for (const hour of [0, 3, 6.5, 9, 12, 15.5, 18, 21]) {
      traffic.setTimeOfDay(hour);
      const city = traffic.getCityTraffic();
      expect(city.isRushHour).toBe(false);
      expect(city.averageCongestion).toBe(offPeak.averageCongestion);
    }
  });

  it("supports midnight-wrapping windows and sums overlapping intensities", () => {
    const traffic = new TrafficSystem(makeRoadChain(), {
      rushWindows: [
        { startHour: 22, endHour: 2, intensity: 3 },
        { startHour: 7, endHour: 9, intensity: 2 },
        { startHour: 8, endHour: 10, intensity: 1 },
      ],
    });

    traffic.setTimeOfDay(23);
    expect(traffic.isRushHour()).toBe(true);
    expect(traffic.segmentState(CHAIN_SEGMENT)!.demandLoad).toBe(3);

    traffic.setTimeOfDay(1); // Inside the wrapped window.
    expect(traffic.segmentState(CHAIN_SEGMENT)!.demandLoad).toBe(3);

    traffic.setTimeOfDay(8.5); // Both morning windows overlap.
    expect(traffic.segmentState(CHAIN_SEGMENT)!.demandLoad).toBe(3);

    traffic.setTimeOfDay(12);
    expect(traffic.isRushHour()).toBe(false);
  });
});

describe("TrafficSystem refuses invalid input without changing state", () => {
  it("rejects malformed hours and loads, keeping everything observable", () => {
    const traffic = new TrafficSystem(makeRoadChain());
    traffic.setTimeOfDay(12);
    traffic.recordSegmentLoad(new Map([[CHAIN_SEGMENT, 3]]));

    expect(traffic.setTimeOfDay(Number.NaN)).toBe(false);
    expect(traffic.setTimeOfDay(Number.POSITIVE_INFINITY)).toBe(false);
    expect(traffic.getCityTraffic().hourOfDay).toBe(12);

    const before = traffic.segmentState(CHAIN_SEGMENT)!;
    expect(traffic.recordSegmentLoad(new Map([["not-a-segment", 1]]))).toBe(
      false
    );
    expect(traffic.recordSegmentLoad(new Map([[CHAIN_SEGMENT, -1]]))).toBe(
      false
    );
    expect(
      traffic.recordSegmentLoad(new Map([[CHAIN_SEGMENT, Number.NaN]]))
    ).toBe(false);
    expect(traffic.segmentState(CHAIN_SEGMENT)).toEqual(before);

    // An empty map is valid and clears the load.
    expect(traffic.recordSegmentLoad(new Map())).toBe(true);
    expect(traffic.segmentState(CHAIN_SEGMENT)!.vehicleLoad).toBe(0);
  });

  it("falls back to defaults for malformed construction options", () => {
    const sane = new TrafficSystem(makeRoadChain());
    const junkOptions = {
      saturationDensity: -1,
      minSpeedFactor: 0,
      rushWindows: [{ startHour: "morning", endHour: 9, intensity: -2 }],
    };
    const junk = new TrafficSystem(
      makeRoadChain(),
      junkOptions as unknown as ConstructorParameters<typeof TrafficSystem>[1]
    );

    junk.setTimeOfDay(8);
    sane.setTimeOfDay(8);
    expect(junk.segmentState(CHAIN_SEGMENT)).toEqual(
      sane.segmentState(CHAIN_SEGMENT)
    );
  });
});

describe("VehicleSystem slowdown under congestion", () => {
  it("takes the same trip measurably longer on a congested segment", () => {
    const start = { x: 0, y: 0, z: 0 };
    const destination = { x: 10, y: 0, z: 0 };

    // Free flow: ten units at 0.5 units per tick is exactly 20 ticks.
    const freeFlow = new VehicleSystem(makeRoadChain());
    freeFlow.registerVehicle("van", "delivery", {
      start,
      destination,
      speed: SPEED,
    });
    expect(driveUntilArrived(freeFlow, "van")).toBe(20);

    // The van alone on the segment (load 1 over 10 units) already
    // congests it: density 0.1 against the 0.2 saturation point gives
    // congestion 1/3 and a 0.75 speed factor → 27 ticks.
    const soloTraffic = new TrafficSystem(makeRoadChain());
    soloTraffic.setTimeOfDay(12);
    const solo = new VehicleSystem(makeRoadChain(), { traffic: soloTraffic });
    solo.registerVehicle("van", "delivery", {
      start,
      destination,
      speed: SPEED,
    });
    expect(driveUntilArrived(solo, "van")).toBe(27);

    // Rush hour adds commuter demand on top of the van: density 0.3,
    // congestion 0.6, speed factor 0.55 → 37 ticks. Heavier traffic,
    // longer travel — the user-visible outcome.
    const rushTraffic = new TrafficSystem(makeRoadChain());
    rushTraffic.setTimeOfDay(8);
    const rush = new VehicleSystem(makeRoadChain(), { traffic: rushTraffic });
    rush.registerVehicle("van", "delivery", {
      start,
      destination,
      speed: SPEED,
    });
    const rushTicks = driveUntilArrived(rush, "van");
    expect(rushTicks).toBe(37);
    expect(rushTicks).toBeGreaterThan(27); // Congested beats free-flow.

    // Midday with the very same wiring takes the slower-but-not-rush trip,
    // proving the extra delay came from the rush window, not the wiring.
    const middayTraffic = new TrafficSystem(makeRoadChain());
    middayTraffic.setTimeOfDay(12);
    const midday = new VehicleSystem(makeRoadChain(), {
      traffic: middayTraffic,
    });
    midday.registerVehicle("van", "delivery", {
      start,
      destination,
      speed: SPEED,
    });
    expect(driveUntilArrived(midday, "van")).toBe(27);
  });

  it("keeps vehicles moving under maximum congestion via the speed floor", () => {
    // A near-zero saturation point pushes congestion arbitrarily close to
    // 1 even for a single vehicle, exercising the minimum-speed floor.
    const traffic = new TrafficSystem(makeRoadChain(), {
      saturationDensity: 1e-6,
    });
    traffic.setTimeOfDay(12);
    traffic.recordSegmentLoad(new Map([[CHAIN_SEGMENT, 1]]));

    const state = traffic.segmentState(CHAIN_SEGMENT)!;
    expect(state.congestion).toBeGreaterThan(0.99);
    expect(state.speedFactor).toBeGreaterThanOrEqual(0.25);
    expect(state.speedFactor).toBeLessThan(1);

    const system = new VehicleSystem(makeRoadChain(), { traffic });
    system.registerVehicle("van", "waste", {
      start: { x: 0, y: 0, z: 0 },
      destination: { x: 10, y: 0, z: 0 },
      speed: SPEED,
    });
    system.advance(DT);

    // One tick at the floored speed covers roughly 0.5 × 0.25 = 0.125
    // units — slow, but never zero.
    const snapshot = system.vehicleOf("van");
    expect(snapshot?.position.x).toBeGreaterThan(0);
    expect(snapshot?.position.x).toBeCloseTo(0.125, 3);

    // And the trip completes: the floor guarantees progress to arrival.
    const ticks = driveUntilArrived(system, "van", 200);
    expect(ticks).toBeGreaterThan(0);
  });
});

describe("traffic inspection surface", () => {
  it("exposes readable per-segment snapshots and the citywide summary", () => {
    const traffic = new TrafficSystem(makeRoadChain());
    traffic.setTimeOfDay(12);

    expect(traffic.listSegmentIds()).toEqual([CHAIN_SEGMENT]);
    expect(traffic.segmentState(CHAIN_SEGMENT)).toMatchObject({
      segmentId: CHAIN_SEGMENT,
      fromNodeId: "r1",
      toNodeId: "r2",
      length: 10,
      vehicleLoad: 0,
      demandLoad: 0,
      congestion: 0,
      speedFactor: 1,
    });

    traffic.recordSegmentLoad(new Map([[CHAIN_SEGMENT, 5]]));
    const state = traffic.segmentState(CHAIN_SEGMENT)!;
    expect(state.vehicleLoad).toBe(5);
    expect(state.density).toBeCloseTo(0.5);
    expect(state.congestion).toBeCloseTo(0.7142857, 5);

    const city = traffic.getCityTraffic();
    expect(city).toMatchObject({
      hourOfDay: 12,
      isRushHour: false,
      segmentCount: 1,
      occupiedSegmentCount: 1,
      totalVehicleLoad: 5,
      busiestSegmentId: CHAIN_SEGMENT,
    });
    expect(city.averageCongestion).toBeCloseTo(state.congestion);
    expect(city.maxCongestion).toBeCloseTo(state.congestion);
  });
});
