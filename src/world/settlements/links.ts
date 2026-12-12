import type { NavNode } from "../../nav/types.js";
import type { GeneratedCity } from "../generation/types.js";

/**
 * One inter-settlement link over the road network: the shortest route (in
 * hops) between the road node nearest each settlement's centre. Links make
 * connectivity an explicit fact of the generated world — commuters and any
 * future trade routes read them instead of re-deriving reachability.
 */
export interface SettlementLink {
  /** First settlement of the pair, in declaration order. */
  readonly fromId: string;
  /** Second settlement of the pair, in declaration order. */
  readonly toId: string;
  /** Road edges along the connecting route; 0 only for one shared node. */
  readonly hops: number;
  /** World-space length of that route, in units. */
  readonly distance: number;
}

/** One undirected hop in the road graph, with its walked length. */
interface Hop {
  readonly other: string;
  readonly length: number;
}

/** Breadth-first route record: edge count plus walked length. */
interface Route {
  readonly hops: number;
  readonly distance: number;
}

/**
 * Links every unordered pair of settlements with their shortest road-network
 * route. Deterministic: representatives come from fixed array order and the
 * breadth-first search walks neighbours in edge-array order. A pair whose
 * representatives cannot reach each other yields no link — on a generated
 * road grid every pair connects, and a missing link is a defect a test can
 * see rather than a silent fallback.
 */
export function buildSettlementLinks(city: GeneratedCity): SettlementLink[] {
  const settlements = city.settlements ?? [];
  if (settlements.length < 2) return [];

  const positions = new Map<string, NavNode["position"]>();
  for (const node of city.roadNodes) positions.set(node.id, node.position);

  const adjacency = new Map<string, Hop[]>();
  for (const edge of city.roadEdges) {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    if (from === undefined || to === undefined) continue;
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    neighborsOf(adjacency, edge.from).push({ other: edge.to, length });
    neighborsOf(adjacency, edge.to).push({ other: edge.from, length });
  }

  // One representative road node per settlement: the node closest to the
  // settlement's bounds centre, first array entry winning exact ties.
  const representatives = new Map<string, string | null>();
  for (const settlement of settlements) {
    const cx = (settlement.bounds.minX + settlement.bounds.maxX) / 2;
    const cz = (settlement.bounds.minZ + settlement.bounds.maxZ) / 2;
    let bestId: string | null = null;
    let bestDistanceSq = Infinity;
    for (const node of city.roadNodes) {
      const dx = node.position.x - cx;
      const dz = node.position.z - cz;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq < bestDistanceSq) {
        bestDistanceSq = distanceSq;
        bestId = node.id;
      }
    }
    representatives.set(settlement.id, bestId);
  }

  const links: SettlementLink[] = [];
  for (let i = 0; i < settlements.length; i++) {
    for (let j = i + 1; j < settlements.length; j++) {
      const start = representatives.get(settlements[i].id) ?? null;
      const goal = representatives.get(settlements[j].id) ?? null;
      if (start === null || goal === null) continue;
      const route = shortestRoute(adjacency, start, goal);
      if (route === null) continue;
      links.push({
        fromId: settlements[i].id,
        toId: settlements[j].id,
        hops: route.hops,
        distance: route.distance,
      });
    }
  }
  return links;
}

/** BFS from start to goal over the undirected adjacency, fixed order. */
function shortestRoute(
  adjacency: ReadonlyMap<string, readonly Hop[]>,
  start: string,
  goal: string
): Route | null {
  if (start === goal) return { hops: 0, distance: 0 };
  const visited = new Set<string>([start]);
  let frontier: { id: string; hops: number; distance: number }[] = [
    { id: start, hops: 0, distance: 0 },
  ];
  while (frontier.length > 0) {
    const next: typeof frontier = [];
    for (const step of frontier) {
      for (const hop of adjacency.get(step.id) ?? []) {
        if (visited.has(hop.other)) continue;
        const hops = step.hops + 1;
        const distance = step.distance + hop.length;
        if (hop.other === goal) return { hops, distance };
        visited.add(hop.other);
        next.push({ id: hop.other, hops, distance });
      }
    }
    frontier = next;
  }
  return null;
}

function neighborsOf(adjacency: Map<string, Hop[]>, id: string): Hop[] {
  let list = adjacency.get(id);
  if (list === undefined) {
    list = [];
    adjacency.set(id, list);
  }
  return list;
}
