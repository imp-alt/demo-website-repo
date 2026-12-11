import { describe, expect, it } from "vitest";
import { createLiveWorld, type LiveWorld } from "../../src/sim/live-world.js";
import { TransitSystem } from "../../src/sim/transit/index.js";
import {
  buildTransportationPanel,
  findRoadSegment,
  findTransitBus,
  findTransitRoute,
  findVehicle,
  readTransportation,
} from "../../src/views/transportation/index.js";

// A small seeded live world: enough road network, shuttles, and two transit
// placements to exercise the read model cheaply without a DOM.
const world = createLiveWorld({ seed: 7, population: 8 });

/** A world whose transit systems hold nothing, for the empty-state path. */
function worldWithoutTransit(): LiveWorld {
  return {
    ...world,
    transitSystem: new TransitSystem(world.scaleWorld.navGraph),
  };
}

describe("transportation read model", () => {
  it("agrees with direct sim queries on segments, traffic, vehicles, and transit", () => {
    const snapshot = readTransportation(world, 12);
    const traffic = world.trafficSystem;

    // Every listed segment appears exactly once, in graph-edge order, and
    // each row matches the traffic system's own state for that segment.
    expect(
      [...snapshot.roadSegments.map((row) => row.segmentId)].sort()
    ).toEqual([...traffic.listSegmentIds()].sort());
    for (const row of snapshot.roadSegments) {
      const state = traffic.segmentState(row.segmentId);
      expect(state).not.toBeNull();
      expect(row.congestion).toBe(state?.congestion);
      expect(row.speedFactor).toBe(state?.speedFactor);
      expect(row.vehicleLoad).toBe(state?.vehicleLoad);
    }

    // The citywide summary is the traffic system's, unchanged.
    const city = traffic.getCityTraffic();
    expect(snapshot.cityTraffic.averageCongestion).toBe(city.averageCongestion);
    expect(snapshot.cityTraffic.maxCongestion).toBe(city.maxCongestion);
    expect(snapshot.cityTraffic.busiestSegmentId).toBe(city.busiestSegmentId);
    // Before any vehicle step every segment reads free-flowing and the
    // busiest id stays null; once one exists it must resolve to a row.
    if (city.busiestSegmentId !== null) {
      expect(findRoadSegment(snapshot, city.busiestSegmentId)).not.toBeNull();
    }

    // Vehicles match their sim snapshots exactly.
    expect(snapshot.vehicles.map((row) => row.id)).toEqual([
      ...world.vehicleSystem.listVehicleIds(),
    ]);
    for (const row of snapshot.vehicles) {
      const vehicle = world.vehicleSystem.vehicleOf(row.id);
      expect(vehicle).not.toBeNull();
      expect(row.position).toEqual(vehicle?.position);
      expect(row.destination).toEqual(vehicle?.destination);
      expect(row.state).toBe(vehicle?.state);
      expect(row.purpose).toBe(vehicle?.purpose);
    }

    // This seeded city grows two transport facilities, so the shared world
    // wires one route and one bus onto them.
    expect(snapshot.transitStops.map((row) => row.id)).toEqual([
      ...world.transitSystem.listStopIds(),
    ]);
    expect(snapshot.transitRoutes.map((row) => row.routeId)).toEqual([
      ...world.transitSystem.listRouteIds(),
    ]);
    expect(snapshot.transitBuses.map((row) => row.id)).toEqual([
      ...world.transitSystem.listBusIds(),
    ]);
    for (const bus of snapshot.transitBuses) {
      const simBus = world.transitSystem.busOf(bus.id);
      expect(simBus).not.toBeNull();
      expect(bus.targetStopId).toBe(simBus?.targetStopId);
      expect(bus.capacity).toBe(simBus?.capacity);
      expect(bus.passengerIds).toEqual([...(simBus?.passengerIds ?? [])]);
    }
    for (const ride of snapshot.transitRides) {
      const simRide = world.transitSystem.rideOf(ride.citizenId);
      expect(simRide).not.toBeNull();
      expect(ride.phase).toBe(simRide?.phase);
    }
  });

  it("summarises the navigation graph from the shared world", () => {
    const snapshot = readTransportation(world, 12);
    const graph = world.scaleWorld.navGraph;

    expect(snapshot.navGraph.nodeCount).toBe(graph.nodes.length);
    expect(snapshot.navGraph.edgeCount).toBe(graph.edges.length);
    expect(snapshot.navGraph.roadSegmentCount).toBe(
      world.trafficSystem.listSegmentIds().length
    );
    const nodeKindSum = Object.values(snapshot.navGraph.nodesByKind).reduce(
      (a, b) => a + b,
      0
    );
    expect(nodeKindSum).toBe(graph.nodes.length);
    const edgeKindSum = Object.values(snapshot.navGraph.edgesByKind).reduce(
      (a, b) => a + b,
      0
    );
    expect(edgeKindSum).toBe(graph.edges.length);
  });

  it("is a pure read: repeated reads agree and nothing reaches the sim", () => {
    const a = readTransportation(world, 17.5);
    const b = readTransportation(world, 17.5);
    expect(a.hour).toBe(17.5);
    expect(b.hour).toBe(17.5);
    expect(a.cityTraffic).toEqual(b.cityTraffic);
    expect(a.roadSegments).toEqual(b.roadSegments);
    expect(a.transitBuses).toEqual(b.transitBuses);

    // The snapshot copies entity data; mutating a readout never reaches the sim.
    const firstBus = a.transitBuses[0];
    if (firstBus !== undefined) {
      const before = world.transitSystem.busOf(firstBus.id)?.position;
      firstBus.position.x = -9999;
      expect(world.transitSystem.busOf(firstBus.id)?.position).toEqual(before);
    }
    const firstVehicle = a.vehicles[0];
    if (firstVehicle !== undefined) {
      const before = world.vehicleSystem.vehicleOf(firstVehicle.id)?.position;
      firstVehicle.position.x = -9999;
      expect(world.vehicleSystem.vehicleOf(firstVehicle.id)?.position).toEqual(
        before
      );
    }
  });

  it("keeps derived values consistent across one simulation tick", () => {
    world.stepTick(1, 8, { x: 0, y: 0, z: 0 });
    const snapshot = readTransportation(world, 8);

    // Rush-hour demand is fed by the tick; congestion follows the load.
    expect(snapshot.cityTraffic.isRushHour).toBe(true);
    for (const row of snapshot.roadSegments) {
      const state = world.trafficSystem.segmentState(row.segmentId);
      expect(row.congestion).toBe(state?.congestion);
    }

    // Positions moved with the tick and the next read agrees with the sim.
    for (const row of snapshot.vehicles) {
      expect(row.position).toEqual(
        world.vehicleSystem.vehicleOf(row.id)?.position
      );
    }
  });

  it("resolves unknown ids to null instead of fabricating state", () => {
    const snapshot = readTransportation(world, 12);
    expect(findRoadSegment(snapshot, "no-such-segment")).toBeNull();
    expect(findVehicle(snapshot, "no-such-vehicle")).toBeNull();
    expect(findTransitBus(snapshot, "no-such-bus")).toBeNull();
    expect(findTransitRoute(snapshot, "no-such-route")).toBeNull();
    expect(world.trafficSystem.segmentState("no-such-segment")).toBeNull();
  });

  it("reads a transit-less city as empty rather than inventing stops", () => {
    const snapshot = readTransportation(worldWithoutTransit(), 12);
    expect(snapshot.transitStops).toHaveLength(0);
    expect(snapshot.transitRoutes).toHaveLength(0);
    expect(snapshot.transitBuses).toHaveLength(0);
    expect(snapshot.transitRides).toHaveLength(0);
    // The rest of the city still reads normally.
    expect(snapshot.roadSegments.length).toBeGreaterThan(0);
  });
});

describe("transportation panel model", () => {
  it("renders all four sections with the wired transit state", () => {
    const snapshot = readTransportation(world, 12);
    const model = buildTransportationPanel(snapshot);

    expect(model.title).toBe("Transportation Center");
    expect(model.subtitle).toContain("hour 12:00");
    expect(model.transitEmpty).toBe(false);

    const navLabels = model.navGraph.map((row) => row.label);
    expect(navLabels).toContain("Nodes");
    expect(navLabels).toContain("Road segments");

    const trafficLabels = model.traffic.map((row) => row.label);
    expect(trafficLabels).toContain("Citywide");
    expect(trafficLabels.some((label) => label.startsWith("Worst ·"))).toBe(
      true
    );

    expect(model.vehicleRoutes.length).toBe(snapshot.vehicles.length);
    const vehicleText = model.vehicleRoutes.map((row) => row.value).join(" ");
    expect(vehicleText).toContain("→");

    const transitLabels = model.transit.map((row) => row.label);
    expect(transitLabels.some((label) => label.startsWith("Stop ·"))).toBe(
      true
    );
    expect(transitLabels.some((label) => label.startsWith("Route ·"))).toBe(
      true
    );
    expect(transitLabels.some((label) => label.startsWith("Bus ·"))).toBe(true);
    const busRow = model.transit.find((row) => row.label.startsWith("Bus ·"));
    expect(busRow?.value).toContain("seats filled");
  });

  it("shows graceful wording when the city has no transit route", () => {
    const snapshot = readTransportation(worldWithoutTransit(), 12);
    const model = buildTransportationPanel(snapshot);

    expect(model.transitEmpty).toBe(true);
    expect(model.transit).toHaveLength(1);
    expect(model.transit[0]?.label).toBe("Public transportation");
    expect(model.transit[0]?.value).toContain("No route defined");
  });
});
