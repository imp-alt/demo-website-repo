/** A 2D position in world coordinates (x, y). */
export interface Position {
  x: number;
  y: number;
}

/** Unique identifier for a building. */
export type BuildingId = string;

/** The kind of a navigation graph node. */
export type NavNodeKind =
  "road" | "sidewalk" | "building-entry" | "building-exit";

/** The kind of a navigation graph edge. */
export type NavEdgeKind = "road" | "sidewalk" | "crossing" | "door";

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
  buildingId: BuildingId;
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
