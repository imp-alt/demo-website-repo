import { describe, expect, it } from "vitest";
import defaultCity from "../../src/world/generation/definitions/default-city.json";
import type { WorldDefinition } from "../../src/world/generation/types.js";
import {
  generateCity,
  toNavGraph,
} from "../../src/world/generation/generate.js";
import { createTerrainQueries } from "../../src/world/terrain/index.js";
import { isRoadEdgeKind } from "../../src/nav/types.js";
import type { NavGraph } from "../../src/nav/types.js";
import { SCALE_CITY_DEFINITION } from "../../src/sim/population.js";

/** The classic flat world: destination-driven roads without rivers. */
const flatDefinition = defaultCity as unknown as WorldDefinition;

/** The same city over generated terrain, so rivers and elevation exist. */
const generatedDefinition: WorldDefinition = {
  ...flatDefinition,
  id: "hilly-road-network",
  terrain: { kind: "generated" },
};

/**
 * Pendant-chain length cap enforced by the network's pruning pass: a chain
 * that ends in another leaf must never exceed this many world units. Chains
 * ending at a junction (road degree >= 3) are legal street spurs.
 */
const DEAD_END_LIMIT = 30;

/**
 * Tolerance for road-node elevation equality. The generator assigns each
 * road node y = queries.heightAt(x, z) at the very coordinates stored in the
 * node, so re-sampling with the same deterministic terrain query must match
 * to floating-point noise; anything larger means the node left its ground.
 */
const ELEVATION_EPSILON = 1e-9;

type GeneratedCityLike = ReturnType<typeof generateCity>;

/** Generation is pure, so probing the same definition/seed twice is free. */
const cityCache = new Map<
  string,
  { city: GeneratedCityLike; graph: NavGraph }
>();

function probeCity(
  key: string,
  seed: number,
  definition: WorldDefinition
): { city: GeneratedCityLike; graph: NavGraph } {
  const cached = cityCache.get(key);
  if (cached !== undefined) return cached;
  const city = generateCity(seed, definition);
  const entry = { city, graph: toNavGraph(city) };
  cityCache.set(key, entry);
  return entry;
}

function positionsOf(
  graph: NavGraph
): Map<string, { x: number; y: number; z: number }> {
  return new Map(graph.nodes.map((n) => [n.id, n.position]));
}

/** Undirected adjacency restricted to vehicle-drivable (roadway) edges. */
function roadAdjacency(graph: NavGraph): Map<string, string[]> {
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!isRoadEdgeKind(edge.kind)) continue;
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
    if (!adjacency.has(edge.to)) adjacency.set(edge.to, []);
    adjacency.get(edge.from)!.push(edge.to);
    adjacency.get(edge.to)!.push(edge.from);
  }
  return adjacency;
}

/**
 * Direction-diversity metric (AC1): every roadway edge contributes its
 * bearing mod 180° weighted by edge length. For each of 36 candidate axis
 * angles θ (one every 5°), the score sums lengths of edges whose bearing is
 * within ±10° of θ or θ+90°. The result is the best-pair share of total
 * roadway length; a lattice-dominated network pushes this past 0.5, while
 * uniform-random directions sit near 0.22. Measured worlds range 0.265–0.459.
 */
function bestAxisPairShare(graph: NavGraph): number {
  const positions = positionsOf(graph);
  const bearings: number[] = [];
  const lengths: number[] = [];
  let total = 0;
  for (const edge of graph.edges) {
    if (!isRoadEdgeKind(edge.kind)) continue;
    const a = positions.get(edge.from)!;
    const b = positions.get(edge.to)!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    total += len;
    bearings.push(Math.atan2(b.z - a.z, b.x - a.x));
    lengths.push(len);
  }
  // Smallest angle between a bearing and an axis direction, mod 180°.
  const axisDistance = (bearing: number, axis: number): number => {
    let d = Math.abs(bearing - axis) % Math.PI;
    if (d > Math.PI / 2) d = Math.PI - d;
    return d;
  };
  let best = 0;
  for (let k = 0; k < 36; k++) {
    const theta = (k * Math.PI) / 36;
    let mass = 0;
    for (let i = 0; i < bearings.length; i++) {
      const normalized = ((bearings[i] % Math.PI) + Math.PI) % Math.PI;
      const nearFirst = axisDistance(normalized, theta) <= Math.PI / 18;
      const nearSecond =
        axisDistance(normalized, theta + Math.PI / 2) <= Math.PI / 18;
      if (nearFirst || nearSecond) mass += lengths[i];
    }
    best = Math.max(best, mass / total);
  }
  return best;
}

/** Water predicate against the shipped biome map. */
function waterCheckOf(
  city: GeneratedCityLike
): (x: number, z: number) => boolean {
  const queries = createTerrainQueries(city.terrain);
  return (x: number, z: number): boolean => queries.biomeAt(x, z) === "water";
}

/** First non-bridge roadway edge sampling water along its length, or null. */
function dryEdgeWaterHit(
  graph: NavGraph,
  isWater: (x: number, z: number) => boolean
): string | null {
  const positions = positionsOf(graph);
  for (const edge of graph.edges) {
    if (!isRoadEdgeKind(edge.kind) || edge.kind === "bridge") continue;
    const a = positions.get(edge.from)!;
    const b = positions.get(edge.to)!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(length / 0.25));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (isWater(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) {
        return edge.id;
      }
    }
  }
  return null;
}

/**
 * Bridges exist exactly to carry roads over wet runs. A meandering run can
 * make the straight deck chord cut the corner across dry ground, so a bridge
 * is valid when its chord samples water or when either abutment sits at the
 * water's edge; a bridge whose chord and both abutment neighborhoods are dry
 * means the crossing decision drifted from the biome map.
 */
function bridgeWithoutWater(
  graph: NavGraph,
  isWater: (x: number, z: number) => boolean
): string | null {
  const positions = positionsOf(graph);
  const nearWater = (x: number, z: number, radius: number): boolean => {
    for (let dx = -radius; dx <= radius; dx += 0.5) {
      for (let dz = -radius; dz <= radius; dz += 0.5) {
        if (dx * dx + dz * dz > radius * radius) continue;
        if (isWater(x + dx, z + dz)) return true;
      }
    }
    return false;
  };
  for (const edge of graph.edges) {
    if (edge.kind !== "bridge") continue;
    const a = positions.get(edge.from)!;
    const b = positions.get(edge.to)!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(length / 0.5));
    let hits = 0;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (isWater(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) hits++;
    }
    if (hits === 0 && !nearWater(a.x, a.z, 8) && !nearWater(b.x, b.z, 8)) {
      return edge.id;
    }
  }
  return null;
}

/** Contiguous water runs crossed by the straight segment a→b. */
function waterRunsBetween(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  isWater: (x: number, z: number) => boolean
): number {
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5));
  let runs = 0;
  let wet = false;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const w = isWater(ax + (bx - ax) * t, az + (bz - az) * t);
    if (w && !wet) runs++;
    wet = w;
  }
  return runs;
}

interface DeadEndReport {
  /** Longest pendant chain NOT terminating at a junction (must stay ≤ 30). */
  readonly longestUnexempt: number;
  /** Longest chain terminating at a road-degree ≥ 3 junction (legal spur). */
  readonly longestJunctionTerminated: number;
}

/** Walks every degree-1 pendant chain over roadway-only adjacency. */
function deadEndWalks(graph: NavGraph): DeadEndReport {
  const positions = positionsOf(graph);
  const adjacency = roadAdjacency(graph);
  const roadDegree = new Map<string, number>();
  for (const edge of graph.edges) {
    if (!isRoadEdgeKind(edge.kind)) continue;
    roadDegree.set(edge.from, (roadDegree.get(edge.from) ?? 0) + 1);
    roadDegree.set(edge.to, (roadDegree.get(edge.to) ?? 0) + 1);
  }
  let longestUnexempt = 0;
  let longestJunctionTerminated = 0;
  for (const startId of adjacency.keys()) {
    if ((adjacency.get(startId) ?? []).length !== 1) continue;
    const seen = new Set([startId]);
    let prev = startId;
    let cursor = (adjacency.get(startId) ?? [])[0];
    let len = 0;
    while (!seen.has(cursor)) {
      seen.add(cursor);
      const a = positions.get(prev)!;
      const b = positions.get(cursor)!;
      len += Math.hypot(b.x - a.x, b.z - a.z);
      const nexts = (adjacency.get(cursor) ?? []).filter((n) => n !== prev);
      if (nexts.length !== 1) break;
      prev = cursor;
      cursor = nexts[0];
    }
    if ((roadDegree.get(cursor) ?? 0) >= 3) {
      longestJunctionTerminated = Math.max(longestJunctionTerminated, len);
    } else {
      longestUnexempt = Math.max(longestUnexempt, len);
    }
  }
  return { longestUnexempt, longestJunctionTerminated };
}

/** Largest |y − heightAt(x,z)| deviation over road-kind nodes. */
function worstElevationDrift(
  graph: NavGraph,
  heightAt: (x: number, z: number) => number
): number {
  let worst = 0;
  for (const node of graph.nodes) {
    if (node.kind !== "road") continue;
    const drift = Math.abs(
      node.position.y - heightAt(node.position.x, node.position.z)
    );
    worst = Math.max(worst, drift);
  }
  return worst;
}

/** Largest |Δy| between roadway-edge endpoints. */
function steepestRoadwayVerticalStep(graph: NavGraph): number {
  const positions = positionsOf(graph);
  let steepest = 0;
  for (const edge of graph.edges) {
    if (!isRoadEdgeKind(edge.kind)) continue;
    const a = positions.get(edge.from)!;
    const b = positions.get(edge.to)!;
    steepest = Math.max(steepest, Math.abs(b.y - a.y));
  }
  return steepest;
}

describe("direction diversity (AC1)", () => {
  it("carries no dominant axis pair in any probed world", () => {
    const probes: readonly (readonly [string, number, WorldDefinition])[] = [
      ["flat", 1, flatDefinition],
      ["flat", 42, flatDefinition],
      ["flat", 1234, flatDefinition],
      ["hilly", 1, generatedDefinition],
      ["hilly", 42, generatedDefinition],
      ["scale", 7, SCALE_CITY_DEFINITION],
    ];
    for (const [name, seed, definition] of probes) {
      const { graph } = probeCity(`${name}:${seed}`, seed, definition);
      const share = bestAxisPairShare(graph);
      expect(
        share,
        `${name} seed ${seed}: best axis-pair share measured ${share.toFixed(3)} (uniform random ≈ 0.22)`
      ).toBeLessThan(0.5);
    }
  }, 60_000);
});

describe("single-component connectivity", () => {
  it("reaches every door and road node from the first building door", () => {
    for (const [name, definition] of [
      ["flat", flatDefinition],
      ["hilly", generatedDefinition],
    ] as const) {
      for (let seed = 1; seed <= 8; seed++) {
        const { graph } = probeCity(`${name}:${seed}`, seed, definition);
        const doors = graph.nodes.filter(
          (n) => n.kind === "building-entry" || n.kind === "building-exit"
        );
        expect(
          doors.length,
          `${name} seed ${seed} has no doors`
        ).toBeGreaterThan(0);
        const reached = bfsReachable(graph, doors[0].id);
        const unreachableDoors = doors
          .slice(1)
          .filter((d) => !reached.has(d.id))
          .map((d) => d.id);
        expect(
          unreachableDoors,
          `${name} seed ${seed} doors unreachable from ${doors[0].id}`
        ).toEqual([]);
        const unreachableRoads = graph.nodes
          .filter((n) => n.kind === "road" && !reached.has(n.id))
          .map((n) => n.id);
        expect(
          unreachableRoads,
          `${name} seed ${seed} road nodes unreachable from ${doors[0].id}`
        ).toEqual([]);
      }
    }
  }, 60_000);
});

/** Undirected BFS over ALL graph edges (roadways, sidewalks, doors alike). */
function bfsReachable(graph: NavGraph, startId: string): Set<string> {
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

describe("dead-end pruning (AC4)", () => {
  it("leaves no unexempt pendant chain longer than the limit", () => {
    const probes: readonly (readonly [string, number, WorldDefinition])[] = [
      ["flat", 1, flatDefinition],
      ["flat", 7, flatDefinition],
      ["flat", 42, flatDefinition],
      ["scale", 7, SCALE_CITY_DEFINITION],
    ];
    for (const [name, seed, definition] of probes) {
      const { graph } = probeCity(`${name}:${seed}`, seed, definition);
      const report = deadEndWalks(graph);
      expect(
        report.longestUnexempt,
        `${name} seed ${seed}: unexempt chain measured ${report.longestUnexempt.toFixed(1)} units (junction-terminated spurs up to ${report.longestJunctionTerminated.toFixed(1)} units are legal)`
      ).toBeLessThanOrEqual(DEAD_END_LIMIT);
    }
  }, 60_000);
});

describe("hierarchy (AC3)", () => {
  it("emits every roadway class plus sidewalk and crossing edges", () => {
    const { graph } = probeCity("scale:7", 7, SCALE_CITY_DEFINITION);
    const kinds = new Set(graph.edges.map((e) => e.kind));
    const missing = ["arterial", "street", "dirt"].filter((k) => !kinds.has(k));
    expect(
      missing,
      `missing roadway classes; observed kinds: ${JSON.stringify([...kinds].sort())}`
    ).toEqual([]);
    expect(kinds.has("sidewalk"), "sidewalk edges absent").toBe(true);
    expect(kinds.has("crossing"), "crossing edges absent").toBe(true);
  });

  it("lands trunk arterials on distinct settlement centers", () => {
    const { city, graph } = probeCity("scale:7", 7, SCALE_CITY_DEFINITION);
    const arterialEndpoints = new Set<string>();
    let arterialEdgeCount = 0;
    for (const edge of graph.edges) {
      if (edge.kind !== "arterial") continue;
      arterialEdgeCount++;
      arterialEndpoints.add(edge.from);
      arterialEndpoints.add(edge.to);
    }
    const centers = (city.settlements ?? []).map((s) => ({
      x: (s.bounds.minX + s.bounds.maxX) / 2,
      z: (s.bounds.minZ + s.bounds.maxZ) / 2,
    }));
    if (centers.length < 2) {
      // Definitions without declared settlements have no distinct centers to
      // land on; the hierarchy itself still demands multiple trunks.
      expect(
        arterialEdgeCount,
        `expected ≥ 2 arterial edges without settlements, found ${String(arterialEdgeCount)}`
      ).toBeGreaterThanOrEqual(2);
      return;
    }
    // Destination anchors snap out of water before placement, so a captured
    // landing is allowed to drift by a fixed fraction of the map extent.
    const mapExtent = Math.min(
      city.terrain.columns * city.terrain.cellSize,
      city.terrain.rows * city.terrain.cellSize
    );
    const captureRadius = mapExtent * 0.08;
    const positions = positionsOf(graph);
    const landings = new Set<string>();
    const distances: string[] = [];
    for (const center of centers) {
      let nearest = "";
      let bestDist = Number.POSITIVE_INFINITY;
      for (const id of arterialEndpoints) {
        const p = positions.get(id)!;
        const d = Math.hypot(p.x - center.x, p.z - center.z);
        if (d < bestDist) {
          bestDist = d;
          nearest = id;
        }
      }
      distances.push(
        `center(${center.x.toFixed(0)},${center.z.toFixed(0)}) → ${nearest} @ ${bestDist.toFixed(1)}`
      );
      expect(
        bestDist,
        `no arterial endpoint within ${captureRadius.toFixed(0)} units of center: ${distances.join("; ")}`
      ).toBeLessThanOrEqual(captureRadius);
      landings.add(nearest);
    }
    expect(
      landings.size,
      `trunk landings collide across settlements: ${distances.join("; ")}`
    ).toBe(centers.length);
  });
});

describe("water sanity (AC5)", () => {
  const waterProbes = (): (readonly [string, number, WorldDefinition])[] => [
    ["flat", 1, flatDefinition],
    ["flat", 42, flatDefinition],
    ["hilly", 1, generatedDefinition],
    ["hilly", 42, generatedDefinition],
    ["scale", 7, SCALE_CITY_DEFINITION],
  ];

  it("never routes a non-bridge roadway edge through water", () => {
    for (const [name, seed, definition] of waterProbes()) {
      const { city, graph } = probeCity(`${name}:${seed}`, seed, definition);
      const hit = dryEdgeWaterHit(graph, waterCheckOf(city));
      expect(
        hit,
        `${name} seed ${seed} dry edge over water: ${hit ?? ""}`
      ).toBeNull();
    }
  }, 60_000);

  it("spans every bridge across real water", () => {
    for (const [name, seed, definition] of waterProbes()) {
      const { city, graph } = probeCity(`${name}:${seed}`, seed, definition);
      const stranded = bridgeWithoutWater(graph, waterCheckOf(city));
      expect(
        stranded,
        `${name} seed ${seed} bridge crosses dry ground: ${stranded ?? ""}`
      ).toBeNull();
    }
  }, 60_000);

  it("never builds more bridges than destination pairs require", () => {
    // Legacy definitions declare no true destinations, so a bound only
    // applies where served anchors fix the route endpoints. Every anchor the
    // hierarchy serves counts as a destination: settlement centers plus the
    // district centroids their collectors and parcels hang off. Straight-line
    // water crossings between anchor pairs bound the crossings direct
    // connections need; interior rivers bridged to serve a district count
    // against that same budget instead of multiplying bridges.
    const { city, graph } = probeCity("scale:7", 7, SCALE_CITY_DEFINITION);
    const settlements = city.settlements ?? [];
    expect(settlements.length).toBeGreaterThanOrEqual(2);
    const isWater = waterCheckOf(city);
    const centers = settlements.map((s) => ({
      x: (s.bounds.minX + s.bounds.maxX) / 2,
      z: (s.bounds.minZ + s.bounds.maxZ) / 2,
    }));
    for (const district of city.districts) {
      if (district.id.includes("countryside")) continue;
      centers.push({
        x: (district.bounds.minX + district.bounds.maxX) / 2,
        z: (district.bounds.minZ + district.bounds.maxZ) / 2,
      });
    }
    let requiredRuns = 0;
    for (let i = 0; i < centers.length; i++) {
      for (let j = i + 1; j < centers.length; j++) {
        requiredRuns += waterRunsBetween(
          centers[i].x,
          centers[i].z,
          centers[j].x,
          centers[j].z,
          isWater
        );
      }
    }
    const bridges = graph.edges.filter((e) => e.kind === "bridge").length;
    expect(
      bridges,
      `bridges measured ${String(bridges)} vs straight-line bound ${String(Math.ceil(requiredRuns))}`
    ).toBeLessThanOrEqual(Math.ceil(requiredRuns));
  });
});

describe("terrain-following elevation (AC6)", () => {
  it("places every road node at the generator-sampled ground height", () => {
    // Every road node stores y = queries.heightAt(x, z) evaluated at its own
    // coordinates, so re-sampling must reproduce the stored value exactly.
    let sawRelief = false;
    for (const seed of [1, 2, 42]) {
      const { city, graph } = probeCity(
        `hilly:${seed}`,
        seed,
        generatedDefinition
      );
      const queries = createTerrainQueries(city.terrain);
      const heightAt = (x: number, z: number): number => queries.heightAt(x, z);
      const drift = worstElevationDrift(graph, heightAt);
      expect(
        drift,
        `hilly seed ${seed}: road node elevation drifts ${drift.toExponential(3)} from heightAt`
      ).toBeLessThanOrEqual(ELEVATION_EPSILON);
      const step = steepestRoadwayVerticalStep(graph);
      if (step > 0.01) sawRelief = true;
    }
    // Flat-chording every edge would hide relief; some generated world must
    // show roadway edges climbing across the terrain.
    expect(
      sawRelief,
      "no generated-terrain probe showed any roadway edge with |Δy| > 0.01"
    ).toBe(true);
  }, 60_000);
});

describe("determinism and performance (AC9)", () => {
  it("regenerates deep-equal layouts and nav graphs for the same seed", () => {
    for (const [name, definition] of [
      ["flat", flatDefinition],
      ["hilly", generatedDefinition],
    ] as const) {
      const first = generateCity(2024, definition);
      const second = generateCity(2024, definition);
      expect(second, `${name} layout diverged`).toEqual(first);
      expect(toNavGraph(second), `${name} nav graph diverged`).toEqual(
        toNavGraph(first)
      );
    }
  }, 60_000);

  it("diverges road geometry between seeds", () => {
    const one = generateCity(5, flatDefinition);
    const two = generateCity(6, flatDefinition);
    expect(two.roadNodes).not.toEqual(one.roadNodes);
  });

  it("generates the scale world well inside the budget", () => {
    const startedAt = performance.now();
    generateCity(7, SCALE_CITY_DEFINITION);
    const elapsedMs = performance.now() - startedAt;
    expect(
      elapsedMs,
      `scale generation took ${elapsedMs.toFixed(0)} ms (budget 3000 ms)`
    ).toBeLessThan(3000);
  });
});
