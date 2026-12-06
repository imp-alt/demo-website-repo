import type { Citizen, Building, Position } from "../core/types/index.js";
import type { NavGraph, NavNode, NavEdge } from "../nav/types.js";
import { buildGraph, createBuildingEntryPoint } from "../nav/builder.js";
import { createCitizen } from "./citizen.js";
import { createBuilding } from "./buildings.js";

/**
 * The minimal world for the reference slice: one citizen, two buildings,
 * and a navigation graph connecting them.
 */
export interface World {
  readonly citizen: Citizen;
  readonly buildings: readonly Building[];
  readonly navGraph: NavGraph;
}

/**
 * Creates the minimal world for the reference slice.
 *
 * The world contains:
 * - One citizen starting at building A's entry point.
 * - Two buildings: A (home) and B (work), 20 units apart on the Z axis.
 * - A navigation graph with two road nodes and door edges connecting them
 *   to the buildings' entry and exit points.
 */
export function createWorld(): World {
  // Building A at origin, building B 20 units south.
  const buildingAPosition: Position = { x: 0, y: 0, z: 0 };
  const buildingBPosition: Position = { x: 0, y: 0, z: 20 };

  const buildingA = createBuilding(
    "building-a",
    "residential",
    buildingAPosition
  );
  const buildingB = createBuilding(
    "building-b",
    "commercial",
    buildingBPosition
  );

  // Citizen starts at building A's entry point with appearance seed 42.
  const citizen = createCitizen("citizen-1", "Alice", 42, buildingA.entryPoint);

  // Navigation graph: two road nodes (one near each building) connected by
  // a road edge, with door edges connecting each road node to the buildings.
  const nodes: NavNode[] = [];
  const edges: NavEdge[] = [];

  // Road node near building A (at its entry point).
  const roadNodeA: NavNode = {
    id: "road-a",
    position: buildingA.entryPoint,
    kind: "road",
  };
  nodes.push(roadNodeA);

  // Road node near building B (at its entry point).
  const roadNodeB: NavNode = {
    id: "road-b",
    position: buildingB.entryPoint,
    kind: "road",
  };
  nodes.push(roadNodeB);

  // Road edge connecting the two road nodes.
  const roadEdge: NavEdge = {
    id: "road-edge-1",
    from: "road-a",
    to: "road-b",
    kind: "road",
  };
  edges.push(roadEdge);

  // Door edges from road nodes to building entry/exit points.
  const entryA = createBuildingEntryPoint(
    buildingA.id,
    buildingA.entryPoint,
    "entry-a",
    "building-entry",
    nodes,
    "door-a-entry"
  );
  nodes.push(entryA.node);
  edges.push(entryA.edge);

  const exitA = createBuildingEntryPoint(
    buildingA.id,
    buildingA.exitPoint,
    "exit-a",
    "building-exit",
    nodes,
    "door-a-exit"
  );
  nodes.push(exitA.node);
  edges.push(exitA.edge);

  const entryB = createBuildingEntryPoint(
    buildingB.id,
    buildingB.entryPoint,
    "entry-b",
    "building-entry",
    nodes,
    "door-b-entry"
  );
  nodes.push(entryB.node);
  edges.push(entryB.edge);

  const exitB = createBuildingEntryPoint(
    buildingB.id,
    buildingB.exitPoint,
    "exit-b",
    "building-exit",
    nodes,
    "door-b-exit"
  );
  nodes.push(exitB.node);
  edges.push(exitB.edge);

  const navGraph = buildGraph(nodes, edges);

  return {
    citizen,
    buildings: [buildingA, buildingB],
    navGraph,
  };
}
