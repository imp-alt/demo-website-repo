import type { Position } from "../../core/types/index.js";
import type { LiveWorld } from "../../sim/live-world.js";
import type { NavEdgeKind, NavNodeKind } from "../../nav/types.js";
import { normalizeHour } from "../../world/districts/activity.js";

/** How many road nodes of each kind the graph summary counts. */
const NODE_KINDS: readonly NavNodeKind[] = [
  "road",
  "sidewalk",
  "building-entry",
  "building-exit",
];

/** How many road edges of each kind the graph summary counts. */
const EDGE_KINDS: readonly NavEdgeKind[] = [
  "road",
  "highway",
  "arterial",
  "street",
  "dirt",
  "bridge",
  "sidewalk",
  "crossing",
  "door",
];

/** Node and edge counts per kind over the city's navigation graph. */
export interface NavGraphSummary {
  /** Total nodes in the graph. */
  readonly nodeCount: number;
  /** Nodes grouped by their kind. */
  readonly nodesByKind: Readonly<Record<NavNodeKind, number>>;
  /** Total edges in the graph. */
  readonly edgeCount: number;
  /** Edges grouped by their kind. */
  readonly edgesByKind: Readonly<Record<NavEdgeKind, number>>;
  /** Drivable road segments: undirected, deduplicated road edges. */
  readonly roadSegmentCount: number;
}

/** The citywide traffic reading for the hour the simulation last ran. */
export interface CityTrafficReadout {
  /** The hour of day the traffic system holds. */
  readonly hourOfDay: number;
  /** Whether that hour falls inside a configured rush-hour window. */
  readonly isRushHour: boolean;
  /** Number of observed road segments. */
  readonly segmentCount: number;
  /** Segments carrying at least one recorded vehicle. */
  readonly occupiedSegmentCount: number;
  /** Real vehicles recorded across all segments. */
  readonly totalVehicleLoad: number;
  /** Mean congestion across all segments, in [0, 1). */
  readonly averageCongestion: number;
  /** Highest single-segment congestion, in [0, 1). */
  readonly maxCongestion: number;
  /** The most congested segment, or null when everything is free-flowing. */
  readonly busiestSegmentId: string | null;
}

/** One drivable road segment's congestion reading. */
export interface RoadSegmentReadout {
  /** The stable undirected segment key. */
  readonly segmentId: string;
  /** Graph node the segment runs from. */
  readonly fromNodeId: string;
  /** Graph node the segment runs to. */
  readonly toNodeId: string;
  /** Segment length in world units. */
  readonly length: number;
  /** Real vehicles occupying the segment right now. */
  readonly vehicleLoad: number;
  /** Virtual commuter demand the current rush windows add. */
  readonly demandLoad: number;
  /** Effective vehicles per world unit. */
  readonly density: number;
  /** Saturating congestion in [0, 1). */
  readonly congestion: number;
  /** Speed multiplier vehicles receive here, in [minFactor, 1]. */
  readonly speedFactor: number;
}

/** One road-network shuttle: where it is and where it is headed. */
export interface VehicleRouteReadout {
  /** The vehicle identifier. */
  readonly id: string;
  /** The operational purpose (delivery, waste, transit, merchant). */
  readonly purpose: string;
  /** The lifecycle state (traveling, arrived, no-path). */
  readonly state: string;
  /** Current simulation position, copied. */
  readonly position: Position;
  /** Registered destination, copied. */
  readonly destination: Position;
  /** Travel speed in world units per simulated second. */
  readonly speed: number;
}

/** One transit stop, copied from the shared world. */
export interface TransitStopReadout {
  /** The stop identifier. */
  readonly id: string;
  /** Ground position of the stop, copied. */
  readonly position: Position;
}

/** One transit route's ordered stop sequence. */
export interface TransitRouteReadout {
  /** The route identifier. */
  readonly routeId: string;
  /** Ordered stop identifiers of the loop. */
  readonly stopIds: readonly string[];
}

/** One route bus: its run target, riders aboard, and position. */
export interface TransitBusReadout {
  /** The bus identifier. */
  readonly id: string;
  /** The route the bus runs. */
  readonly routeId: string;
  /** The stop the bus is currently heading toward. */
  readonly targetStopId: string;
  /** Travel speed in world units per simulated second. */
  readonly speed: number;
  /** Maximum riders aboard at once. */
  readonly capacity: number;
  /** Citizens currently aboard, copied in boarding order. */
  readonly passengerIds: readonly string[];
  /** The bus's authoritative position, copied. */
  readonly position: Position;
  /** The bus's movement lifecycle state. */
  readonly state: string;
}

/** One citizen's transit trip, copied from the shared world. */
export interface TransitRideReadout {
  /** The riding citizen's identifier. */
  readonly citizenId: string;
  /** The route the citizen rides. */
  readonly routeId: string;
  /** The stop where the trip starts. */
  readonly originStopId: string;
  /** The stop where the trip ends. */
  readonly destinationStopId: string;
  /** The trip's current phase (waiting, riding, completed). */
  readonly phase: string;
}

/** A full read of the city's transportation systems at one hour. */
export interface TransportationSnapshot {
  /** The normalized hour [0, 24) the snapshot was read at. */
  readonly hour: number;
  /** Navigation-graph shape: nodes, edges, and drivable segments. */
  readonly navGraph: NavGraphSummary;
  /** The citywide traffic summary for the simulation's current hour. */
  readonly cityTraffic: CityTrafficReadout;
  /** Every observed road segment's congestion reading. */
  readonly roadSegments: readonly RoadSegmentReadout[];
  /** Every registered road-network shuttle. */
  readonly vehicles: readonly VehicleRouteReadout[];
  /** Every defined transit stop. */
  readonly transitStops: readonly TransitStopReadout[];
  /** Every defined transit route. */
  readonly transitRoutes: readonly TransitRouteReadout[];
  /** Every registered route bus. */
  readonly transitBuses: readonly TransitBusReadout[];
  /** Every in-progress citizen transit trip. */
  readonly transitRides: readonly TransitRideReadout[];
}

function countByNodeKind(
  graphNodes: readonly { kind: NavNodeKind }[]
): Record<NavNodeKind, number> {
  const counts = {} as Record<NavNodeKind, number>;
  for (const kind of NODE_KINDS) {
    counts[kind] = 0;
  }
  for (const node of graphNodes) {
    counts[node.kind] = (counts[node.kind] ?? 0) + 1;
  }
  return counts;
}

function countByEdgeKind(
  graphEdges: readonly { kind: NavEdgeKind }[]
): Record<NavEdgeKind, number> {
  const counts = {} as Record<NavEdgeKind, number>;
  for (const kind of EDGE_KINDS) {
    counts[kind] = 0;
  }
  for (const edge of graphEdges) {
    counts[edge.kind] = (counts[edge.kind] ?? 0) + 1;
  }
  return counts;
}

/**
 * Reads the shared world's transportation systems into one deterministic
 * snapshot: the navigation graph's shape, per-segment congestion, road
 * shuttles, and the transit stops, routes, buses, and trips. Pure
 * observation — positions and passenger lists are copied, nothing here
 * writes to the simulation or touches the DOM. The traffic figures reflect
 * the hour the simulation itself last fed the traffic system; `hour` only
 * labels the reading.
 */
export function readTransportation(
  world: LiveWorld,
  hour: number
): TransportationSnapshot {
  const { scaleWorld, trafficSystem, vehicleSystem, transitSystem } = world;
  const graph = scaleWorld.navGraph;

  const nodesByKind = countByNodeKind(graph.nodes);
  const edgesByKind = countByEdgeKind(graph.edges);
  const segmentIds = trafficSystem.listSegmentIds();

  const navGraph: NavGraphSummary = {
    nodeCount: graph.nodes.length,
    nodesByKind,
    edgeCount: graph.edges.length,
    edgesByKind,
    roadSegmentCount: segmentIds.length,
  };

  const city = trafficSystem.getCityTraffic();
  const cityTraffic: CityTrafficReadout = {
    hourOfDay: city.hourOfDay,
    isRushHour: city.isRushHour,
    segmentCount: city.segmentCount,
    occupiedSegmentCount: city.occupiedSegmentCount,
    totalVehicleLoad: city.totalVehicleLoad,
    averageCongestion: city.averageCongestion,
    maxCongestion: city.maxCongestion,
    busiestSegmentId: city.busiestSegmentId,
  };

  const roadSegments: RoadSegmentReadout[] = [];
  for (const segmentId of segmentIds) {
    const state = trafficSystem.segmentState(segmentId);
    if (state === null) {
      // Listed segments always resolve; skipping keeps the row set honest.
      continue;
    }
    roadSegments.push({
      segmentId: state.segmentId,
      fromNodeId: state.fromNodeId,
      toNodeId: state.toNodeId,
      length: state.length,
      vehicleLoad: state.vehicleLoad,
      demandLoad: state.demandLoad,
      density: state.density,
      congestion: state.congestion,
      speedFactor: state.speedFactor,
    });
  }

  const vehicles: VehicleRouteReadout[] = vehicleSystem
    .listVehicleIds()
    .flatMap((id) => {
      const vehicle = vehicleSystem.vehicleOf(id);
      if (vehicle === null) {
        return [];
      }
      return [
        {
          id: vehicle.id,
          purpose: vehicle.purpose,
          state: vehicle.state,
          position: { ...vehicle.position },
          destination: { ...vehicle.destination },
          speed: vehicle.speed,
        },
      ];
    });

  const transitStops: TransitStopReadout[] = transitSystem
    .listStopIds()
    .flatMap((id) => {
      const stop = transitSystem.stopOf(id);
      if (stop === null) {
        return [];
      }
      return [{ id: stop.id, position: { ...stop.position } }];
    });

  const transitRoutes: TransitRouteReadout[] = transitSystem
    .listRouteIds()
    .flatMap((id) => {
      const route = transitSystem.routeOf(id);
      if (route === null) {
        return [];
      }
      return [{ routeId: route.routeId, stopIds: [...route.stopIds] }];
    });

  const transitBuses: TransitBusReadout[] = transitSystem
    .listBusIds()
    .flatMap((id) => {
      const bus = transitSystem.busOf(id);
      if (bus === null) {
        return [];
      }
      return [
        {
          id: bus.id,
          routeId: bus.routeId,
          targetStopId: bus.targetStopId,
          speed: bus.speed,
          capacity: bus.capacity,
          passengerIds: [...bus.passengerIds],
          position: { ...bus.position },
          state: bus.state,
        },
      ];
    });

  const transitRides: TransitRideReadout[] = transitSystem
    .listRideCitizenIds()
    .flatMap((citizenId) => {
      const ride = transitSystem.rideOf(citizenId);
      if (ride === null) {
        return [];
      }
      return [
        {
          citizenId: ride.citizenId,
          routeId: ride.routeId,
          originStopId: ride.originStopId,
          destinationStopId: ride.destinationStopId,
          phase: ride.phase,
        },
      ];
    });

  return {
    hour: normalizeHour(hour),
    navGraph,
    cityTraffic,
    roadSegments,
    vehicles,
    transitStops,
    transitRoutes,
    transitBuses,
    transitRides,
  };
}

/** The road segment row with `segmentId`, or null when absent. */
export function findRoadSegment(
  snapshot: TransportationSnapshot,
  segmentId: string
): RoadSegmentReadout | null {
  return (
    snapshot.roadSegments.find((row) => row.segmentId === segmentId) ?? null
  );
}

/** The vehicle route row with `id`, or null when absent. */
export function findVehicle(
  snapshot: TransportationSnapshot,
  id: string
): VehicleRouteReadout | null {
  return snapshot.vehicles.find((row) => row.id === id) ?? null;
}

/** The transit bus row with `id`, or null when absent. */
export function findTransitBus(
  snapshot: TransportationSnapshot,
  id: string
): TransitBusReadout | null {
  return snapshot.transitBuses.find((row) => row.id === id) ?? null;
}

/** The transit route row with `routeId`, or null when absent. */
export function findTransitRoute(
  snapshot: TransportationSnapshot,
  routeId: string
): TransitRouteReadout | null {
  return snapshot.transitRoutes.find((row) => row.routeId === routeId) ?? null;
}
