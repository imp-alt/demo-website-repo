import type { Position } from "../core/types/index.js";
export type { Position };

/** The kind of a navigation graph node. */
export type NavNodeKind =
  "road" | "sidewalk" | "building-entry" | "building-exit";

/** The kind of a navigation graph edge. */
export type NavEdgeKind =
  | "road"
  | "highway"
  | "arterial"
  | "street"
  | "dirt"
  | "bridge"
  | "sidewalk"
  | "crossing"
  | "door";

/** Every edge kind vehicles may drive on, hierarchy included. */
const ROAD_EDGE_KINDS: readonly NavEdgeKind[] = [
  "road",
  "highway",
  "arterial",
  "street",
  "dirt",
  "bridge",
];

/**
 * True when an edge carries vehicle traffic: the plain road kind plus every
 * hierarchical road class. Consumers must use this instead of comparing
 * against "road" alone so highways, streets, and bridges stay drivable.
 */
export function isRoadEdgeKind(kind: NavEdgeKind): boolean {
  return ROAD_EDGE_KINDS.includes(kind);
}

/** A node in the navigation graph. */
export interface NavNode {
  id: string;
  position: Position;
  kind: NavNodeKind;
}

/** An edge connecting two nodes in the navigation graph. */
export interface NavEdge {
  id: string;
  from: string;
  to: string;
  kind: NavEdgeKind;
}

/** A navigation graph consisting of nodes and edges. */
export interface NavGraph {
  nodes: NavNode[];
  edges: NavEdge[];
}

/** An addressable building entry or exit point. */
export interface BuildingEntryPoint {
  buildingId: string;
  position: Position;
  nodeId: string;
}

/** Plain JSON representation of a NavGraph. */
export interface NavGraphJSON {
  nodes: NavNode[];
  edges: NavEdge[];
}

/** Serialize a NavGraph to a plain JSON-serializable object. */
export function serializeGraph(graph: NavGraph): NavGraphJSON {
  return {
    nodes: graph.nodes.map((n) => ({ ...n })),
    edges: graph.edges.map((e) => ({ ...e })),
  };
}

/** Deserialize a plain JSON object into a NavGraph. */
export function deserializeGraph(json: NavGraphJSON): NavGraph {
  return {
    nodes: json.nodes.map((n) => ({ ...n })),
    edges: json.edges.map((e) => ({ ...e })),
  };
}
