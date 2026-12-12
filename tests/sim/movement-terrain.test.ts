import { beforeEach, describe, expect, it } from "vitest";
import { createCitizen } from "../../src/sim/citizen.js";
import { updateCitizenMovement } from "../../src/sim/movement.js";
import { WALK_SPEED } from "../../src/sim/movement-types.js";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import { buildGraph } from "../../src/nav/builder.js";
import type { NavEdge, NavGraph, NavNode } from "../../src/nav/types.js";

/**
 * Terrain-following movement checks on synthetic graphs whose nodes carry
 * varied elevations like generated terrain does. The invariant under test:
 * simulation Y stays at the citizen's datum while horizontal progress is
 * slope-independent — resting the body on the terrain surface belongs to
 * the render side.
 */

interface ProfilePoint {
  readonly x: number;
  readonly y: number;
}

/** Builds a straight sidewalk path over the given profile of node points. */
function slopedGraph(profile: readonly ProfilePoint[]): NavGraph {
  const nodes: NavNode[] = profile.map((point, index) => ({
    id: `node-${index}`,
    position: { x: point.x, y: point.y, z: 0 },
    kind: "sidewalk",
  }));
  const edges: NavEdge[] = nodes.slice(0, -1).map((node, index) => ({
    id: `edge-${index}`,
    from: node.id,
    to: nodes[index + 1].id,
    kind: "sidewalk",
  }));
  return buildGraph(nodes, edges);
}

const LAST_NODE_ID = "node-3";
const DT = 0.1;

beforeEach(() => {
  clearPathCache();
});

describe("citizen movement on sloped graphs", () => {
  it("keeps the citizen's Y at its datum across varied node elevations", () => {
    const graph = slopedGraph([
      { x: 0, y: 0 },
      { x: 10, y: 6 },
      { x: 20, y: 2 },
      { x: 30, y: 8 },
    ]);
    const citizen = createCitizen("c1", "Alice", 7, { x: 0, y: 0, z: 0 });

    for (let tick = 0; tick < 400; tick++) {
      updateCitizenMovement(citizen, graph, DT, LAST_NODE_ID);
      expect(citizen.position.y).toBe(0);
    }
  });

  it("walks at the same horizontal speed on steep and shallow segments", () => {
    const graph = slopedGraph([
      { x: 0, y: 0 },
      { x: 10, y: 10 }, // steep: one unit up per unit across
      { x: 20, y: 11 }, // shallow: one tenth up per unit across
      { x: 30, y: 12 },
    ]);
    const citizen = createCitizen("c2", "Bob", 9, { x: 0, y: 0, z: 0 });

    let walkedTicks = 0;
    for (let tick = 0; tick < 400; tick++) {
      const beforeX = citizen.position.x;
      updateCitizenMovement(citizen, graph, DT, LAST_NODE_ID);
      if (citizen.position.x >= 30 - 1e-9) break;
      // Every fully-moving tick covers exactly the walk budget horizontally,
      // whether the segment ahead climbs steeply or barely at all.
      expect(citizen.position.x - beforeX).toBeCloseTo(WALK_SPEED * DT, 9);
      walkedTicks++;
    }

    expect(walkedTicks).toBeGreaterThan(0);
    // 30 units at 1.5 u/s over 0.1 s ticks: arrival within the last tick.
    expect(walkedTicks).toBeGreaterThanOrEqual(19);
  });

  it("arrives at the target after walking the horizontal distance", () => {
    const graph = slopedGraph([
      { x: 0, y: 0 },
      { x: 10, y: 6 },
      { x: 20, y: 2 },
      { x: 30, y: 8 },
    ]);
    const citizen = createCitizen("c3", "Cara", 11, { x: 0, y: 0, z: 0 });

    for (let tick = 0; tick < 400; tick++) {
      updateCitizenMovement(citizen, graph, DT, LAST_NODE_ID);
      if (citizen.position.x >= 30 - 1e-9) break;
    }

    expect(citizen.position.x).toBeCloseTo(30, 6);
    expect(citizen.position.z).toBeCloseTo(0, 6);
    expect(citizen.position.y).toBe(0);
  });

  it("moves flat ground identically: XZ progress per tick equals budget", () => {
    const graph = slopedGraph([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 30, y: 0 },
    ]);
    const citizen = createCitizen("c4", "Dan", 13, { x: 0, y: 0, z: 0 });

    updateCitizenMovement(citizen, graph, DT, LAST_NODE_ID);

    expect(citizen.position.x).toBeCloseTo(WALK_SPEED * DT, 9);
    expect(citizen.position.y).toBe(0);
    expect(citizen.position.z).toBe(0);
  });
});
