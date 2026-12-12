import { describe, it, expect } from "vitest";
import defaultCity from "../../src/world/generation/definitions/default-city.json";
import type { WorldDefinition } from "../../src/world/generation/types.js";
import {
  generateCity,
  toNavGraph,
} from "../../src/world/generation/generate.js";
import { isRoadEdgeKind } from "../../src/nav/types.js";
import { createTerrainQueries } from "../../src/world/terrain/index.js";

/** The classic flat world: hierarchy and density gradient without rivers. */
const flatDefinition = defaultCity as unknown as WorldDefinition;

/** The same city over generated terrain, so rivers and elevation exist. */
const generatedDefinition: WorldDefinition = {
  ...flatDefinition,
  id: "hilly-road-network",
  terrain: { kind: "generated" },
};

/** Seeds whose generated worlds were observed carrying every road class. */
const PROBE_SEEDS = [1, 2, 3, 7, 11, 42, 99, 1234];

const ROAD_CLASS_KINDS = [
  "highway",
  "arterial",
  "street",
  "dirt",
  "sidewalk",
] as const;

type GeneratedCityLike = ReturnType<typeof generateCity>;

/**
 * Water hits on non-bridge road edges, sampled the same way the network
 * module validates its chords, so the assertion measures the shipped graph
 * against the biome map rather than an approximation of it.
 */
function waterHitsOnDryEdges(city: GeneratedCityLike): number {
  const queries = createTerrainQueries(city.terrain);
  const positions = new Map(city.roadNodes.map((n) => [n.id, n.position]));
  let hits = 0;
  for (const edge of city.roadEdges) {
    if (edge.kind === "bridge") continue;
    const a = positions.get(edge.from);
    const b = positions.get(edge.to);
    if (!a || !b) continue;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(length / 0.25));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (
        queries.biomeAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t) ===
        "water"
      ) {
        hits++;
      }
    }
  }
  return hits;
}

/** Drivable-edge density per concentric band around the map centre. */
function bandDensities(city: GeneratedCityLike): readonly number[] {
  const bands = [
    { lo: 0, hi: 30 },
    { lo: 30, hi: 60 },
    { lo: 60, hi: 92 },
  ];
  const counts = [0, 0, 0];
  const positions = new Map(city.roadNodes.map((n) => [n.id, n.position]));
  for (const edge of city.roadEdges) {
    if (!isRoadEdgeKind(edge.kind)) continue;
    const a = positions.get(edge.from);
    const b = positions.get(edge.to);
    if (!a || !b) continue;
    const d = Math.hypot((a.x + b.x) / 2, (a.z + b.z) / 2);
    for (let k = 0; k < bands.length; k++) {
      if (d > bands[k].lo && d <= bands[k].hi) counts[k]++;
    }
  }
  return counts.map(
    (count, k) => count / (Math.PI * (bands[k].hi ** 2 - bands[k].lo ** 2))
  );
}

describe("road network types (AC1)", () => {
  it("emits every road class in a generated world", () => {
    for (const seed of PROBE_SEEDS) {
      const city = generateCity(seed, generatedDefinition);
      const kinds = new Set(city.roadEdges.map((e) => e.kind));
      for (const kind of ROAD_CLASS_KINDS) {
        expect(kinds.has(kind), `seed ${seed} missing ${kind}`).toBe(true);
      }
    }
  });

  it("bridges every world that carries a river", () => {
    for (const seed of PROBE_SEEDS) {
      const city = generateCity(seed, generatedDefinition);
      const bridges = city.roadEdges.filter((e) => e.kind === "bridge");
      expect(bridges.length, `seed ${seed} has no bridge`).toBeGreaterThan(0);
      // Bridge spans join dry spans through bank nodes, never dangling.
      const nodeIds = new Set(city.roadNodes.map((n) => n.id));
      for (const bridge of bridges) {
        expect(nodeIds.has(bridge.from)).toBe(true);
        expect(nodeIds.has(bridge.to)).toBe(true);
      }
    }
  });
});

describe("density gradient (AC2)", () => {
  it("decreases monotonically from the centre outward", () => {
    for (const seed of PROBE_SEEDS) {
      const city = generateCity(seed, flatDefinition);
      const [core, middle, outer] = bandDensities(city);
      expect(core, `seed ${seed} core vs middle`).toBeGreaterThan(middle);
      expect(middle, `seed ${seed} middle vs outer`).toBeGreaterThan(outer);
    }
  });
});

describe("bridges over water (AC3)", () => {
  it("never lets a non-bridge edge touch water", () => {
    for (const seed of PROBE_SEEDS) {
      const city = generateCity(seed, generatedDefinition);
      expect(waterHitsOnDryEdges(city), `seed ${seed}`).toBe(0);
    }
  });
});

describe("connectivity (AC4)", () => {
  it("reaches every node from any building door across seeds", () => {
    for (const definition of [flatDefinition, generatedDefinition]) {
      for (let seed = 1; seed <= 12; seed++) {
        const city = generateCity(seed, definition);
        const graph = toNavGraph(city);
        const doors = graph.nodes.filter(
          (n) => n.kind === "building-entry" || n.kind === "building-exit"
        );
        expect(doors.length).toBeGreaterThan(0);
        // BFS from one door must reach every other door and every road node.
        for (const door of [doors[0], doors[doors.length - 1]]) {
          const reached = bfsReachable(graph, door.id);
          for (const other of doors) {
            expect(reached.has(other.id), `seed ${seed}`).toBe(true);
          }
          const roadNodes = graph.nodes.filter((n) => n.kind === "road");
          for (const road of roadNodes) {
            expect(reached.has(road.id), `seed ${seed}`).toBe(true);
          }
        }
      }
    }
  });
});

/** Undirected BFS over all graph edges from one node. */
function bfsReachable(
  graph: ReturnType<typeof toNavGraph>,
  startId: string
): Set<string> {
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
    if (!adjacency.has(edge.to)) adjacency.set(edge.to, []);
    adjacency.get(edge.from)!.push(edge.to);
    adjacency.get(edge.to)!.push(edge.from);
  }
  const seen = new Set([startId]);
  const queue = [startId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of adjacency.get(current) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

describe("organic wander (AC5)", () => {
  it("bows subdivided spans well clear of the straight chord", () => {
    const positions = new Map<string, { x: number; z: number }>();
    for (const seed of PROBE_SEEDS) {
      const city = generateCity(seed, flatDefinition);
      positions.clear();
      for (const node of city.roadNodes) {
        positions.set(node.id, node.position);
      }
      // Walk the roadway chain between neighbouring base intersections and
      // measure how far its inserted nodes bow away from the straight chord.
      let maxDeviation = 0;
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c + 1 < 5; c++) {
          const deviation = maxChainDeviation(
            city,
            `road-${r}-${c}`,
            `road-${r}-${c + 1}`,
            positions
          );
          if (deviation !== null) {
            maxDeviation = Math.max(maxDeviation, deviation);
          }
        }
      }
      expect(
        maxDeviation,
        `seed ${seed} never bows past the organic band`
      ).toBeGreaterThanOrEqual(8);
    }
  });
});

/**
 * Largest perpendicular distance from the chord a→b reached by any non-
 * endpoint node along the roadway edge path connecting them, or null when
 * the two are directly joined or unreachable over road-kind edges.
 */
function maxChainDeviation(
  city: GeneratedCityLike,
  fromId: string,
  toId: string,
  positions: Map<string, { x: number; z: number }>
): number | null {
  const adjacency = new Map<string, string[]>();
  for (const edge of city.roadEdges) {
    if (!isRoadEdgeKind(edge.kind)) continue;
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
    if (!adjacency.has(edge.to)) adjacency.set(edge.to, []);
    adjacency.get(edge.from)!.push(edge.to);
    adjacency.get(edge.to)!.push(edge.from);
  }
  // Breadth-first walk collects the shortest roadway path; with no rivers on
  // flat terrain this is exactly the subdivided span between the pair.
  const parent = new Map<string, string>([[fromId, fromId]]);
  const queue = [fromId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === toId) break;
    for (const next of adjacency.get(current) ?? []) {
      if (!parent.has(next)) {
        parent.set(next, current);
        queue.push(next);
      }
    }
  }
  if (!parent.has(toId)) return null;
  const chain: { x: number; z: number }[] = [];
  let cursor = toId;
  while (cursor !== fromId) {
    chain.unshift(positions.get(cursor)!);
    cursor = parent.get(cursor)!;
  }
  // The chord runs between the two base intersections themselves; chain
  // holds every node strictly between them.
  const a = positions.get(fromId)!;
  const b = positions.get(toId)!;
  const chordLength = Math.hypot(b.x - a.x, b.z - a.z);
  if (chordLength < 1e-9) return null;
  let maxDeviation = 0;
  for (const p of chain) {
    const deviation = Math.abs(
      ((b.x - a.x) * (a.z - p.z) - (a.x - p.x) * (b.z - a.z)) / chordLength
    );
    maxDeviation = Math.max(maxDeviation, deviation);
  }
  return maxDeviation;
}

describe("determinism (AC5)", () => {
  it("regenerates deep-equal layouts, networks, and nav graphs", () => {
    for (const definition of [flatDefinition, generatedDefinition]) {
      const first = generateCity(2024, definition);
      const second = generateCity(2024, definition);
      expect(second).toEqual(first);
      expect(toNavGraph(second)).toEqual(toNavGraph(first));
    }
  });

  it("diverges between seeds in road geometry", () => {
    const one = generateCity(5, flatDefinition);
    const two = generateCity(6, flatDefinition);
    // Seeded jitter moves every line, so node positions diverge even when
    // the edge topology keeps the same shape.
    expect(two.roadNodes).not.toEqual(one.roadNodes);
  });
});
