import type {
  NavNode,
  NavEdge,
  NavGraph,
  BuildingEntryPoint,
  Position,
} from "./types.js";

/**
 * Validates that every edge references existing nodes and returns the graph.
 * Throws if any edge references a non-existent node.
 */
export function buildGraph(nodes: NavNode[], edges: NavEdge[]): NavGraph {
  const nodeIds = new Set(nodes.map((n) => n.id));

  for (const edge of edges) {
    if (!nodeIds.has(edge.from)) {
      throw new Error(
        `Edge "${edge.id}" references non-existent node "${edge.from}"`
      );
    }
    if (!nodeIds.has(edge.to)) {
      throw new Error(
        `Edge "${edge.id}" references non-existent node "${edge.to}"`
      );
    }
  }

  return { nodes, edges };
}

/**
 * Creates a building entry/exit pair: a NavNode of the given kind and a door
 * edge connecting it to the nearest road or sidewalk node.
 *
 * Returns the node, the edge, and a BuildingEntryPoint descriptor.
 */
export function createBuildingEntryPoint(
  buildingId: string,
  position: Position,
  nodeId: string,
  kind: "building-entry" | "building-exit",
  nodes: NavNode[],
  edgeId: string
): {
  node: NavNode;
  edge: NavEdge;
  entryPoint: BuildingEntryPoint;
} {
  const node: NavNode = { id: nodeId, position, kind };

  // Find the nearest road or sidewalk node to connect to.
  let nearestId: string | null = null;
  let nearestDist = Infinity;

  for (const n of nodes) {
    if (n.kind === "road" || n.kind === "sidewalk") {
      const dx = n.position.x - position.x;
      const dy = n.position.y - position.y;
      const dz = n.position.z - position.z;
      const dist = dx * dx + dy * dy + dz * dz;
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestId = n.id;
      }
    }
  }

  if (nearestId === null) {
    throw new Error(
      `No road or sidewalk node found to connect building entry "${nodeId}"`
    );
  }

  const edge: NavEdge = {
    id: edgeId,
    from: nearestId,
    to: nodeId,
    kind: "door",
  };

  const entryPoint: BuildingEntryPoint = {
    buildingId,
    position,
    nodeId,
  };

  return { node, edge, entryPoint };
}
