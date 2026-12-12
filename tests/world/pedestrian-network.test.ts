import { describe, expect, it } from "vitest";
import defaultCity from "../../src/world/generation/definitions/default-city.json";
import type { WorldDefinition } from "../../src/world/generation/types.js";
import {
  generateCity,
  toNavGraph,
} from "../../src/world/generation/generate.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import {
  findPedestrianPath,
  isWalkSurfaceKind,
} from "../../src/nav/pedestrian.js";
import { isRoadEdgeKind } from "../../src/nav/types.js";
import type { NavEdgeKind, NavGraph, Position } from "../../src/nav/types.js";
import type { RoadLayout } from "../../src/world/roads-types.js";
import { graphToRoadLayout } from "../../src/nav/roads.js";

const definition = defaultCity as unknown as WorldDefinition;

/** Deterministic seed matching the world-generation test convention. */
const SEED = 42;

/**
 * A roadway counts as "having a sidewalk available" when a pavement runs
 * parallel within this distance of the walked step: the road half-width plus
 * the generation gap plus the pavement itself leaves room for node jitter.
 */
const SIDEWALK_ALONGSIDE_THRESHOLD = 6;

/** Dot-product floor (~30°) for calling a pavement parallel to a step. */
const PARALLEL_DOT_MIN = 0.866;

/**
 * Corner zone around intersections and crosswalks where the generated
 * sidewalk geometry legitimately meets a roadway. Mid-block is far beyond
 * this: blocks here span roughly 25 units, so a true mid-block crossing
 * lands well past the zone.
 */
const DESIGNATED_ZONE_RADIUS = 8;

function buildWorld(seed: number = SEED) {
  const city = generateCity(seed, definition);
  const graph = toNavGraph(city);
  return { city, graph };
}

function nodePosition(graph: NavGraph, nodeId: string): Position {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error(`missing node "${nodeId}"`);
  return node.position;
}

function distance(a: Position, b: Position): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Distance from point p to segment ab, in the x/z plane. */
function pointSegmentDistance(p: Position, a: Position, b: Position): number {
  const ax = a.x;
  const az = a.z;
  const bx = b.x;
  const bz = b.z;
  const dx = bx - ax;
  const dz = bz - az;
  const segLenSq = dx * dx + dz * dz;
  if (segLenSq === 0) return Math.hypot(p.x - ax, p.z - az);
  let t = ((p.x - ax) * dx + (p.z - az) * dz) / segLenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (ax + t * dx), p.z - (az + t * dz));
}

/** The kind of the single edge connecting two adjacent path nodes. */
function edgeKindBetween(
  graph: NavGraph,
  a: string,
  b: string
): NavEdgeKind | null {
  for (const edge of graph.edges) {
    if (
      (edge.from === a && edge.to === b) ||
      (edge.from === b && edge.to === a)
    ) {
      return edge.kind;
    }
  }
  return null;
}

interface PathStep {
  kind: NavEdgeKind;
  from: string;
  to: string;
  length: number;
}

/** Decomposes a routed path into its per-edge steps with lengths. */
function pathSteps(graph: NavGraph, path: readonly string[]): PathStep[] {
  const steps: PathStep[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const from = path[i];
    const to = path[i + 1];
    const kind = edgeKindBetween(graph, from, to);
    if (kind === null) {
      throw new Error(`path step ${from} -> ${to} has no graph edge`);
    }
    steps.push({
      kind,
      from,
      to,
      length: distance(nodePosition(graph, from), nodePosition(graph, to)),
    });
  }
  return steps;
}

/**
 * True when a pavement polyline runs parallel to and beside the step, i.e.
 * the route had a sidewalk available next to this stretch of travel. The
 * pavement must cover most of the step, not merely brush one end of it:
 * sidewalk spans terminate at intersections, and a leg leaving an
 * intersection shares a corner with the previous span's pavement without
 * having it alongside.
 */
function sidewalkRunsAlongside(
  layout: RoadLayout,
  a: Position,
  b: Position
): boolean {
  const stepDirX = b.x - a.x;
  const stepDirZ = b.z - a.z;
  const stepLen = Math.hypot(stepDirX, stepDirZ);
  if (stepLen === 0) return false;
  const ux = stepDirX / stepLen;
  const uz = stepDirZ / stepLen;

  for (const pavement of layout.pavements) {
    const paveDirX = pavement.toPosition.x - pavement.fromPosition.x;
    const paveDirZ = pavement.toPosition.z - pavement.fromPosition.z;
    const paveLen = Math.hypot(paveDirX, paveDirZ);
    if (paveLen === 0) continue;
    const dot = Math.abs((ux * paveDirX + uz * paveDirZ) / paveLen);
    if (dot < PARALLEL_DOT_MIN) continue;

    // Project both extents onto the step axis; a pavement running alongside
    // must overlap the step's neighbourhood, not just reach its endpoint.
    const paveProjA =
      (pavement.fromPosition.x - a.x) * ux +
      (pavement.fromPosition.z - a.z) * uz;
    const paveProjB =
      (pavement.toPosition.x - a.x) * ux + (pavement.toPosition.z - a.z) * uz;
    const overlap =
      Math.min(stepLen, Math.max(paveProjA, paveProjB)) -
      Math.max(0, Math.min(paveProjA, paveProjB));
    if (overlap < stepLen * 0.5) continue;

    // Sample the step finely enough that no nearby pavement slips between
    // samples; require most of the step to sit within the alongside band.
    const samples = Math.max(2, Math.ceil(stepLen / 2));
    let closeSamples = 0;
    for (let s = 0; s <= samples; s++) {
      const t = s / samples;
      const q = {
        x: a.x + stepDirX * t,
        z: a.z + stepDirZ * t,
        y: 0,
      };
      if (
        pointSegmentDistance(q, pavement.fromPosition, pavement.toPosition) <=
        SIDEWALK_ALONGSIDE_THRESHOLD
      ) {
        closeSamples += 1;
      }
    }
    if (closeSamples / (samples + 1) >= 0.6) return true;
  }
  return false;
}

/** True when a position sits in an intersection or crosswalk corner zone. */
function inDesignatedZone(layout: RoadLayout, p: Position): boolean {
  for (const intersection of layout.intersections) {
    const d = Math.hypot(
      intersection.position.x - p.x,
      intersection.position.z - p.z
    );
    if (d <= DESIGNATED_ZONE_RADIUS) return true;
  }
  for (const crossing of layout.crossings) {
    const d = Math.hypot(crossing.position.x - p.x, crossing.position.z - p.z);
    if (d <= DESIGNATED_ZONE_RADIUS) return true;
  }
  return false;
}

/** Deterministic route sampling: stride through the entrance list. */
function samplePairs(entryNodes: readonly string[]): [string, string][] {
  const stride = Math.max(1, Math.floor(entryNodes.length / 7));
  const pairs: [string, string][] = [];
  for (let i = 0; i < entryNodes.length; i++) {
    const target = entryNodes[(i * stride + 3) % entryNodes.length];
    if (target !== entryNodes[i]) pairs.push([entryNodes[i], target]);
  }
  return pairs;
}

describe("pedestrian network (W11)", () => {
  it("connects every building entrance to the pedestrian network", () => {
    const { city, graph } = buildWorld();

    const sidewalkNodes = graph.nodes.filter((n) => n.kind === "sidewalk");
    expect(sidewalkNodes.length).toBeGreaterThan(0);
    // A stable reference point on the sidewalk layer every route aims at.
    const reference = [...sidewalkNodes].sort((a, b) =>
      a.id < b.id ? -1 : 1
    )[0].id;

    const nodeIds = new Set(graph.nodes.map((n) => n.id));
    for (const building of city.buildings) {
      const entryNode = `${building.id}-entry`;
      const exitNode = `${building.id}-exit`;
      expect(nodeIds.has(entryNode)).toBe(true);
      expect(nodeIds.has(exitNode)).toBe(true);

      // Each entrance hangs off the network through a door edge anchored at
      // a road or sidewalk node.
      const doorEdge = graph.edges.find(
        (e) => e.kind === "door" && (e.from === entryNode || e.to === entryNode)
      );
      expect(doorEdge).toBeDefined();
      const anchor =
        doorEdge!.from === entryNode ? doorEdge!.to : doorEdge!.from;
      const anchorNode = graph.nodes.find((n) => n.id === anchor);
      expect(
        anchorNode?.kind === "road" || anchorNode?.kind === "sidewalk"
      ).toBe(true);

      // The pedestrian router carries a citizen from the door to the
      // sidewalk layer and back out again.
      expect(findPedestrianPath(graph, entryNode, reference)).not.toBeNull();
      expect(findPedestrianPath(graph, exitNode, reference)).not.toBeNull();
      expect(findPedestrianPath(graph, entryNode, exitNode)).not.toBeNull();
    }
  });

  it("uses sidewalks for at least 90% of the walked distance where they exist", () => {
    const { city, graph } = buildWorld();
    clearPathCache();
    const layout = graphToRoadLayout(graph);

    let walkDistance = 0;
    let roadWithoutSidewalk = 0;
    let roadWithSidewalk = 0;
    let totalDistance = 0;

    for (const [start, target] of samplePairs(
      city.buildings.map((b) => `${b.id}-entry`)
    )) {
      const path = findPedestrianPath(graph, start, target);
      expect(path).not.toBeNull();
      if (path === null) continue;
      for (const step of pathSteps(graph, path)) {
        totalDistance += step.length;
        if (isWalkSurfaceKind(step.kind)) {
          walkDistance += step.length;
        } else if (isRoadEdgeKind(step.kind)) {
          const alongside = sidewalkRunsAlongside(
            layout,
            nodePosition(graph, step.from),
            nodePosition(graph, step.to)
          );
          if (alongside) roadWithSidewalk += step.length;
          else roadWithoutSidewalk += step.length;
        }
      }
    }

    expect(
      walkDistance + roadWithoutSidewalk + roadWithSidewalk
    ).toBeGreaterThan(0);
    // Where a pavement ran beside the route, the citizen walked on it.
    // Road-only stretches (downtown cores, rural dirt) carry no sidewalk in
    // the generated world and are excluded from the measure, per the card's
    // "where available" clause.
    const available = walkDistance + roadWithSidewalk;
    const sidewalkUsage = available === 0 ? 1 : walkDistance / available;
    console.info(
      `[pedestrian-network] sidewalk usage where available: ${(sidewalkUsage * 100).toFixed(1)}% ` +
        `(walk ${walkDistance.toFixed(0)}, road-with-sidewalk ${roadWithSidewalk.toFixed(0)}, ` +
        `road-no-sidewalk ${roadWithoutSidewalk.toFixed(0)} of ${totalDistance.toFixed(0)} units)`
    );
    expect(sidewalkUsage).toBeGreaterThanOrEqual(0.9);
  });

  it("crosses vehicle roads only at designated crossings", () => {
    const { city, graph } = buildWorld();
    clearPathCache();
    const layout = graphToRoadLayout(graph);
    expect(layout.segments.length).toBeGreaterThan(0);

    const epsilon = 1e-6;

    for (const [start, target] of samplePairs(
      city.buildings.map((b) => `${b.id}-entry`)
    )) {
      const path = findPedestrianPath(graph, start, target);
      expect(path).not.toBeNull();
      if (path === null) continue;

      for (const step of pathSteps(graph, path)) {
        const a = nodePosition(graph, step.from);
        const b = nodePosition(graph, step.to);
        for (const segment of layout.segments) {
          const fx = segment.fromPosition.x;
          const fz = segment.fromPosition.z;
          const dx = segment.toPosition.x - fx;
          const dz = segment.toPosition.z - fz;
          const segLen = Math.hypot(dx, dz);
          if (segLen === 0) continue;
          const ux = dx / segLen;
          const uz = dz / segLen;
          // Lateral offset from the roadway centre line, in the x/z plane.
          const latA = -(a.x - fx) * uz + (a.z - fz) * ux;
          const latB = -(b.x - fx) * uz + (b.z - fz) * ux;
          // Only judge steps that move from one side of the corridor to the
          // other; steps hugging the centre line (intersection anchors) are
          // ambiguous and left to the crossing edges themselves.
          if (Math.abs(latA) < epsilon || Math.abs(latB) < epsilon) continue;
          if (Math.sign(latA) === Math.sign(latB)) continue;
          // Project onto the roadway axis; ignore corridors the step never
          // reaches along their length.
          const pad = segment.width / 2 + epsilon;
          const projA = (a.x - fx) * ux + (a.z - fz) * uz;
          const projB = (b.x - fx) * ux + (b.z - fz) * uz;
          const lo = Math.min(projA, projB);
          const hi = Math.max(projA, projB);
          if (hi < -pad || lo > segLen + pad) continue;

          // Where the step meets the centre line: crossings inside an
          // intersection or crosswalk corner zone are designated points.
          const t = latA / (latA - latB);
          const crossPoint = {
            x: a.x + (b.x - a.x) * t,
            z: a.z + (b.z - a.z) * t,
            y: 0,
          };
          if (inDesignatedZone(layout, crossPoint)) continue;

          expect(
            step.kind,
            `step ${step.from} -> ${step.to} (${step.kind}) crosses the roadway ` +
              `between designated crossings at (${crossPoint.x.toFixed(1)}, ${crossPoint.z.toFixed(1)})`
          ).toBe("crossing");
        }
      }
    }
  });

  it("routes the same paths for the same seeded world", () => {
    const first = buildWorld(SEED);
    const second = buildWorld(SEED);
    clearPathCache();

    const entries = first.city.buildings.map((b) => `${b.id}-entry`);
    for (let i = 0; i < entries.length; i++) {
      const target = entries[(i + 5) % entries.length];
      const pathA = findPedestrianPath(first.graph, entries[i], target);
      const pathB = findPedestrianPath(second.graph, entries[i], target);
      expect(pathB).toEqual(pathA);
    }

    // Re-routing after a cache drop reproduces the same sequence.
    clearPathCache();
    for (let i = 0; i < entries.length; i++) {
      const target = entries[(i + 5) % entries.length];
      const pathA = findPedestrianPath(first.graph, entries[i], target);
      const pathAgain = findPedestrianPath(first.graph, entries[i], target);
      expect(pathAgain).toEqual(pathA);
    }
  });
});
