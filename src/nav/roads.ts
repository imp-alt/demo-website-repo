import type { NavGraph } from "./types.js";
import { isRoadEdgeKind } from "./types.js";
import type {
  RoadLayout,
  RoadSegment,
  Intersection,
  Pavement,
  Crossing,
} from "../world/roads-types.js";

/** Default road width in world units. */
const ROAD_WIDTH = 4;

/** Rendered segment width per drivable edge class. */
const SEGMENT_WIDTHS: Readonly<Record<string, number>> = {
  road: ROAD_WIDTH,
  highway: 6,
  arterial: 5,
  street: ROAD_WIDTH,
  dirt: 3,
  bridge: 5,
};

/** Default pavement width in world units. */
const PAVEMENT_WIDTH = 1.5;

/** Default intersection size (square, same as road width). */
const INTERSECTION_SIZE = ROAD_WIDTH;

/** Number of stripes in a pedestrian crossing. */
const CROSSING_STRIPE_COUNT = 5;

/**
 * Converts a navigation graph into a road layout suitable for mesh generation.
 *
 * Walks the graph edges and classifies them:
 * - drivable road edges (any {@link isRoadEdgeKind}) → RoadSegment
 * - sidewalk edges → Pavement
 * - crossing edges → Crossing
 *
 * Detects intersections where multiple road edges meet at the same node.
 */
export function graphToRoadLayout(navGraph: NavGraph): RoadLayout {
  const segments: RoadSegment[] = [];
  const intersections: Intersection[] = [];
  const pavements: Pavement[] = [];
  const crossings: Crossing[] = [];

  // Build a lookup map for node positions.
  const nodeMap = new Map<string, { x: number; y: number; z: number }>();
  for (const node of navGraph.nodes) {
    nodeMap.set(node.id, node.position);
  }

  // Count road edges per node to detect intersections.
  const roadEdgeCount = new Map<string, string[]>();
  for (const edge of navGraph.edges) {
    if (isRoadEdgeKind(edge.kind)) {
      if (!roadEdgeCount.has(edge.from)) {
        roadEdgeCount.set(edge.from, []);
      }
      if (!roadEdgeCount.has(edge.to)) {
        roadEdgeCount.set(edge.to, []);
      }
      roadEdgeCount.get(edge.from)!.push(edge.id);
      roadEdgeCount.get(edge.to)!.push(edge.id);
    }
  }

  // Classify edges into segments, pavements, and crossings.
  for (const edge of navGraph.edges) {
    const fromPos = nodeMap.get(edge.from);
    const toPos = nodeMap.get(edge.to);
    if (!fromPos || !toPos) continue;

    switch (edge.kind) {
      case "road":
      case "highway":
      case "arterial":
      case "street":
      case "dirt":
      case "bridge":
        segments.push({
          id: edge.id,
          fromNodeId: edge.from,
          toNodeId: edge.to,
          fromPosition: fromPos,
          toPosition: toPos,
          width: SEGMENT_WIDTHS[edge.kind] ?? ROAD_WIDTH,
          kind: edge.kind,
        });
        break;

      case "sidewalk":
        pavements.push({
          id: edge.id,
          fromNodeId: edge.from,
          toNodeId: edge.to,
          fromPosition: fromPos,
          toPosition: toPos,
          width: PAVEMENT_WIDTH,
        });
        break;

      case "crossing": {
        // Determine direction based on the edge geometry.
        const dx = Math.abs(toPos.x - fromPos.x);
        const dz = Math.abs(toPos.z - fromPos.z);
        const direction: "x" | "z" = dx >= dz ? "x" : "z";
        crossings.push({
          id: edge.id,
          position: fromPos,
          direction,
          stripeCount: CROSSING_STRIPE_COUNT,
          width: ROAD_WIDTH,
        });
        break;
      }

      case "door":
        // Door edges are not rendered as road infrastructure.
        break;
    }
  }

  // Detect intersections: nodes with 2+ road edges connected.
  for (const [nodeId, edgeIds] of roadEdgeCount) {
    if (edgeIds.length >= 2) {
      const pos = nodeMap.get(nodeId);
      if (pos) {
        intersections.push({
          id: `intersection-${nodeId}`,
          position: pos,
          connectedEdgeIds: edgeIds,
          width: INTERSECTION_SIZE,
        });
      }
    }
  }

  return { segments, intersections, pavements, crossings };
}
