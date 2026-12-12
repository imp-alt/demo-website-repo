import type { Position } from "../../core/types/index.js";
import type { NavGraph } from "../../nav/types.js";
import { isRoadEdgeKind } from "../../nav/types.js";
import { roadSegmentKey } from "../traffic/index.js";
import type {
  TrafficCongestionSource,
  VehicleMotionState,
  VehicleOptions,
  VehiclePurpose,
  VehicleSnapshot,
  VehicleSystemOptions,
} from "./vehicles-types.js";

/** The vehicle purposes the simulation recognizes; anything else is refused. */
const KNOWN_PURPOSES: ReadonlySet<string> = new Set<VehiclePurpose>([
  "delivery",
  "waste",
  "transit",
  "merchant",
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isKnownPurpose(value: unknown): value is VehiclePurpose {
  return typeof value === "string" && KNOWN_PURPOSES.has(value);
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
 * The drivable part of a navigation graph: nodes reachable over
 * road-kind edges and their bidirectional adjacency. Sidewalk, crossing,
 * and door edges are not drivable, so vehicles never use them.
 */
interface RoadNetwork {
  /** Node positions keyed by node id, for every node on a road edge. */
  readonly positions: ReadonlyMap<string, Position>;
  /** Bidirectional adjacency restricted to road-kind edges. */
  readonly adjacency: ReadonlyMap<string, readonly string[]>;
}

/** Extracts the road-only subgraph from a navigation graph. */
function buildRoadNetwork(graph: NavGraph): RoadNetwork {
  const nodePositions = new Map<string, Position>();
  for (const node of graph.nodes) {
    nodePositions.set(node.id, node.position);
  }

  const positions = new Map<string, Position>();
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!isRoadEdgeKind(edge.kind)) {
      continue;
    }
    const from = nodePositions.get(edge.from);
    const to = nodePositions.get(edge.to);
    if (!from || !to) {
      // Dangling edge reference — it cannot be driven on.
      continue;
    }
    positions.set(edge.from, from);
    positions.set(edge.to, to);
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
    if (!adjacency.has(edge.to)) adjacency.set(edge.to, []);
    adjacency.get(edge.from)!.push(edge.to);
    adjacency.get(edge.to)!.push(edge.from);
  }

  return { positions, adjacency };
}

interface Vehicle {
  readonly id: string;
  readonly purpose: VehiclePurpose;
  /** Mutable so setDestination can re-task the vehicle; snapshots copy it. */
  destination: Position;
  readonly speed: number;
  position: Position;
  previousPosition: Position;
  /** Ordered road-node ids forming the current route, or null when unreachable. */
  path: readonly string[] | null;
  /** Index of the segment the vehicle is on (0-based, points into path). */
  segmentIndex: number;
  state: VehicleMotionState;
}

/**
 * Vehicle movement on the road network: vehicles carry an operational
 * purpose (delivery, waste, transit, merchant) and a destination, and drive the
 * road-kind edges of a navigation graph toward it at `speed × dt`.
 *
 * The module owns the state; the caller drives it with
 * `advance(dtSeconds)` once per simulated tick. Each advance records the
 * position the vehicle held at the end of the previous advance alongside
 * the new one, and `renderPosition(id, alpha)` blends between the two so
 * the renderer stays smooth between ticks without ever drifting from sim
 * truth: the interpolated position is a pure function of the stored tick
 * positions, and at a tick boundary it equals the snapshot position
 * exactly.
 *
 * Routing is road-restricted and computed inside this module: sidewalks,
 * crossings, and door edges are never driven, and the global pathfinding
 * cache is not shared, because its keys are bare node-id pairs that would
 * collide across differently filtered graphs.
 *
 * When a traffic congestion source is connected through the constructor,
 * every advance records which road segment each traveling vehicle
 * occupies and scales that vehicle's movement budget by the segment's
 * speed factor before moving it, so congested streets slow vehicles down.
 * With no source connected the system behaves exactly as if traffic did
 * not exist: every vehicle travels at its registered speed.
 *
 * Invalid inputs — an empty id, an unknown
 * purpose, a non-positive or non-finite speed, a malformed position, a
 * negative or non-finite duration — are refused without changing any
 * state.
 */
export class VehicleSystem {
  private readonly roads: RoadNetwork;
  private readonly vehicles = new Map<string, Vehicle>();
  private readonly traffic: TrafficCongestionSource | null;

  constructor(graph: NavGraph, options?: VehicleSystemOptions) {
    this.roads = buildRoadNetwork(graph);
    this.traffic = options?.traffic ?? null;
  }

  /**
   * Registers `vehicleId` with `purpose`, starting at `options.start`
   * and bound for `options.destination`, both resolved to the nearest
   * road-network node. If no road path connects the two, the vehicle is
   * registered in the observable `no-path` state and stays put. Every
   * invalid argument, and any start or destination off the road network,
   * is refused without changing any state.
   */
  registerVehicle(
    vehicleId: string,
    purpose: VehiclePurpose,
    options: VehicleOptions
  ): void {
    if (!isNonEmptyString(vehicleId) || !isKnownPurpose(purpose)) {
      return;
    }
    if (
      !options ||
      !isPosition(options.start) ||
      !isPosition(options.destination)
    ) {
      return;
    }
    if (!isFiniteNumber(options.speed) || options.speed <= 0) {
      return;
    }

    const startNodeId = this.nearestRoadNode(options.start);
    const destinationNodeId = this.nearestRoadNode(options.destination);
    if (!startNodeId || !destinationNodeId) {
      return;
    }

    const path = this.shortestRoadPath(startNodeId, destinationNodeId);
    const startPosition = this.roads.positions.get(startNodeId)!;
    this.vehicles.set(vehicleId, {
      id: vehicleId,
      purpose,
      destination: { ...options.destination },
      speed: options.speed,
      position: { ...startPosition },
      previousPosition: { ...startPosition },
      path,
      segmentIndex: 0,
      state: !path ? "no-path" : path.length >= 2 ? "traveling" : "arrived",
    });
  }

  /**
   * Re-tasks a vehicle toward `destination`, recomputing its road path
   * from the road-network node nearest the vehicle's current position.
   * Returns false — with no state change — for an unknown vehicle or a
   * malformed destination. An unreachable destination is recorded and
   * leaves the vehicle in the observable `no-path` state, returning
   * false as well.
   */
  setDestination(vehicleId: string, destination: Position): boolean {
    const vehicle = this.vehicles.get(vehicleId);
    if (!vehicle || !isPosition(destination)) {
      return false;
    }

    const destinationNodeId = this.nearestRoadNode(destination);
    if (!destinationNodeId) {
      return false;
    }

    const fromNodeId = this.nearestRoadNode(vehicle.position);
    const path = fromNodeId
      ? this.shortestRoadPath(fromNodeId, destinationNodeId)
      : null;

    vehicle.destination = { ...destination };
    if (!path) {
      vehicle.path = null;
      vehicle.state = "no-path";
      return false;
    }

    if (fromNodeId) {
      // Resume from the node nearest the vehicle's current position.
      vehicle.position = { ...this.roads.positions.get(fromNodeId)! };
    }
    vehicle.path = path;
    vehicle.segmentIndex = 0;
    vehicle.state = path.length >= 2 ? "traveling" : "arrived";
    return true;
  }

  /**
   * Advances every traveling vehicle by `dtSeconds` of simulated time:
   * each moves `speed × dtSeconds` along its road path, snapped to road
   * nodes as segments are covered and settling into `arrived` at the
   * final node. With a traffic source connected, the budget is first
   * scaled by the speed factor of the vehicle's current road segment, and
   * the per-segment occupancy is recorded for the source before any
   * vehicle moves. A negative or non-finite duration changes nothing.
   */
  advance(dtSeconds: number): void {
    if (!isFiniteNumber(dtSeconds) || dtSeconds < 0) {
      return;
    }

    if (this.traffic) {
      const load = new Map<string, number>();
      for (const vehicle of this.vehicles.values()) {
        const segmentKey = this.currentSegmentKey(vehicle);
        if (segmentKey === null) {
          continue;
        }
        load.set(segmentKey, (load.get(segmentKey) ?? 0) + 1);
      }
      this.traffic.recordSegmentLoad(load);
    }

    for (const vehicle of this.vehicles.values()) {
      if (vehicle.state !== "traveling" || !vehicle.path) {
        continue;
      }

      vehicle.previousPosition = { ...vehicle.position };

      let budget = vehicle.speed * dtSeconds * this.speedFactorFor(vehicle);
      while (budget > 0 && vehicle.segmentIndex < vehicle.path.length - 1) {
        const currentId = vehicle.path[vehicle.segmentIndex];
        const nextId = vehicle.path[vehicle.segmentIndex + 1];
        const currentNode = this.roads.positions.get(currentId);
        const nextNode = this.roads.positions.get(nextId);
        if (!currentNode || !nextNode) {
          // Defensive: the path only holds known road-network nodes.
          return;
        }

        const segDist = distance(currentNode, nextNode);
        if (segDist === 0) {
          // Zero-length segment: skip to the next.
          vehicle.segmentIndex++;
          continue;
        }

        const distToNext = distance(vehicle.position, nextNode);
        if (distToNext <= budget) {
          // Reach the next node: snap to it, advance the segment, and
          // carry the leftover budget onto the following segment.
          vehicle.position = { ...nextNode };
          vehicle.segmentIndex++;
          budget -= distToNext;
        } else {
          // Move toward the next node along the road-edge geometry.
          const dirX = (nextNode.x - currentNode.x) / segDist;
          const dirY = (nextNode.y - currentNode.y) / segDist;
          const dirZ = (nextNode.z - currentNode.z) / segDist;
          vehicle.position = {
            x: vehicle.position.x + dirX * budget,
            y: vehicle.position.y + dirY * budget,
            z: vehicle.position.z + dirZ * budget,
          };
          budget = 0;
        }
      }

      if (vehicle.segmentIndex >= vehicle.path.length - 1) {
        const finalId = vehicle.path[vehicle.path.length - 1];
        const finalNode = this.roads.positions.get(finalId);
        if (finalNode) {
          vehicle.position = { ...finalNode };
        }
        vehicle.state = "arrived";
      }
    }
  }

  /**
   * The render-side position of `vehicleId` blended between the previous
   * and current tick positions at `alpha` — the fraction of the tick
   * interval already elapsed — clamped to [0, 1]. Returns null for an
   * unknown vehicle or a non-finite alpha. This is derived purely from
   * stored sim positions; renderers must not integrate it separately.
   */
  renderPosition(vehicleId: string, alpha: number): Position | null {
    const vehicle = this.vehicles.get(vehicleId);
    if (!vehicle || !isFiniteNumber(alpha)) {
      return null;
    }
    const t = Math.min(1, Math.max(0, alpha));
    return {
      x:
        vehicle.previousPosition.x +
        (vehicle.position.x - vehicle.previousPosition.x) * t,
      y:
        vehicle.previousPosition.y +
        (vehicle.position.y - vehicle.previousPosition.y) * t,
      z:
        vehicle.previousPosition.z +
        (vehicle.position.z - vehicle.previousPosition.z) * t,
    };
  }

  /**
   * A read-only snapshot of `vehicleId`'s state, or null when the
   * vehicle is not registered.
   */
  vehicleOf(vehicleId: string): VehicleSnapshot | null {
    const vehicle = this.vehicles.get(vehicleId);
    if (!vehicle) {
      return null;
    }
    return {
      id: vehicle.id,
      purpose: vehicle.purpose,
      destination: { ...vehicle.destination },
      speed: vehicle.speed,
      position: { ...vehicle.position },
      previousPosition: { ...vehicle.previousPosition },
      state: vehicle.state,
    };
  }

  /** The IDs of every registered vehicle, in first-seen order. */
  listVehicleIds(): readonly string[] {
    return [...this.vehicles.keys()];
  }

  /**
   * The stable key of the road segment `vehicle` is currently on, or null
   * when it is not traveling along a multi-node path. Both endpoints come
   * from the vehicle's own route, so the key always names a real road
   * edge of the graph the system was built from.
   */
  private currentSegmentKey(vehicle: Vehicle): string | null {
    if (vehicle.state !== "traveling" || !vehicle.path) {
      return null;
    }
    if (vehicle.segmentIndex >= vehicle.path.length - 1) {
      return null;
    }
    return roadSegmentKey(
      vehicle.path[vehicle.segmentIndex],
      vehicle.path[vehicle.segmentIndex + 1]
    );
  }

  /**
   * The movement-budget multiplier for `vehicle`: the traffic source's
   * factor for its current segment, or 1 without a source. A source
   * reporting a non-finite or non-positive factor is treated as free-flow
   * — bad data must neither stop nor teleport vehicles.
   */
  private speedFactorFor(vehicle: Vehicle): number {
    if (!this.traffic) {
      return 1;
    }
    const segmentKey = this.currentSegmentKey(vehicle);
    if (segmentKey === null) {
      return 1;
    }
    const factor = this.traffic.speedFactorForSegment(segmentKey);
    return isFiniteNumber(factor) && factor > 0 ? factor : 1;
  }

  /** The road-network node nearest `position`, or null when there is none. */
  private nearestRoadNode(position: Position): string | null {
    let nearestId: string | null = null;
    let nearestDist = Infinity;
    for (const [nodeId, nodePosition] of this.roads.positions) {
      const dist = distance(position, nodePosition);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestId = nodeId;
      }
    }
    return nearestId;
  }

  /**
   * Shortest road path between two road-network nodes as an ordered list
   * of node ids (inclusive), or null when none exists. Dijkstra over the
   * road-only adjacency with Euclidean edge lengths; computed here rather
   * than through the shared pathfinding cache, whose bare node-id keys
   * would collide across differently filtered graphs.
   */
  private shortestRoadPath(
    startId: string,
    endId: string
  ): readonly string[] | null {
    if (startId === endId) {
      return [startId];
    }

    const distances = new Map<string, number>();
    const previous = new Map<string, string>();
    const settled = new Set<string>();
    distances.set(startId, 0);

    for (;;) {
      let current: string | null = null;
      let best = Infinity;
      for (const [nodeId, d] of distances) {
        if (!settled.has(nodeId) && d < best) {
          best = d;
          current = nodeId;
        }
      }
      if (current === null || current === endId) {
        break;
      }
      settled.add(current);

      const currentPosition = this.roads.positions.get(current)!;
      for (const neighborId of this.roads.adjacency.get(current) ?? []) {
        if (settled.has(neighborId)) {
          continue;
        }
        const neighborPosition = this.roads.positions.get(neighborId)!;
        const candidate = best + distance(currentPosition, neighborPosition);
        if (candidate < (distances.get(neighborId) ?? Infinity)) {
          distances.set(neighborId, candidate);
          previous.set(neighborId, current);
        }
      }
    }

    if (!previous.has(endId)) {
      return null;
    }

    const path = [endId];
    let node = endId;
    while (node !== startId) {
      node = previous.get(node)!;
      path.unshift(node);
    }
    return path;
  }
}
