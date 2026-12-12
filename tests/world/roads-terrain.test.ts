import { describe, it, expect } from "vitest";
import * as THREE from "three";
import defaultCity from "../../src/world/generation/definitions/default-city.json";
import type { WorldDefinition } from "../../src/world/generation/types.js";
import {
  generateCity,
  toNavGraph,
} from "../../src/world/generation/generate.js";
import { createTerrainQueries } from "../../src/world/terrain/index.js";
import { graphToRoadLayout } from "../../src/nav/roads.js";
import { buildRoadNetwork } from "../../src/world/roads.js";

/** The classic city over generated terrain: rivers and real relief exist, so
 * conformance has slopes and a riverbed to fail against. */
const hillyDefinition: WorldDefinition = {
  ...(defaultCity as unknown as WorldDefinition),
  id: "hilly-roads-terrain",
  terrain: { kind: "generated" },
};

/** A probe seed observed carrying bridge spans in the road-network tests. */
const SEED = 42;

/** Every lift the renderer layers above the sampled ground, plus headroom
 * for float32 storage: no conforming vertex may sit outside this band. */
const MIN_CONTACT = -0.01;
const MAX_CONTACT = 0.15;

interface Snapshot {
  readonly name: string;
  readonly positions: number[];
}

function builtGroup(seed: number): {
  group: THREE.Group;
  heightAt: (x: number, z: number) => number;
  layout: ReturnType<typeof graphToRoadLayout>;
} {
  const city = generateCity(seed, hillyDefinition);
  const queries = createTerrainQueries(city.terrain);
  const graph = toNavGraph(city);
  const scene = new THREE.Scene();
  const group = buildRoadNetwork(scene, graph, queries.heightAt);
  return {
    group,
    heightAt: queries.heightAt,
    layout: graphToRoadLayout(graph),
  };
}

/** World-space vertices of one mesh: baked ribbon coordinates plus the
 * mesh's own offset, which only degenerate markers carry. */
function worldVertices(mesh: THREE.Mesh): [number, number, number][] {
  const positions = mesh.geometry.getAttribute("position");
  const out: [number, number, number][] = [];
  for (let i = 0; i < positions.count; i++) {
    out.push([
      positions.getX(i) + mesh.position.x,
      positions.getY(i) + mesh.position.y,
      positions.getZ(i) + mesh.position.z,
    ]);
  }
  return out;
}

describe("terrain-conforming road rendering", () => {
  it("keeps every non-bridge surface within contact tolerance of heightAt", () => {
    const { group, heightAt, layout } = builtGroup(SEED);
    const bridgeIds = new Set(
      layout.segments
        .filter((segment) => segment.kind === "bridge")
        .map((segment) => `segment-${segment.id}`)
    );

    let checkedMeshes = 0;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const child of group.children) {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || bridgeIds.has(mesh.name)) continue;
      // Crossings and pavement ribbons conform too; only bridge decks hold
      // their own chord elevation.
      expect(
        /^(segment|pavement|intersection|crossing|road-marker)-/.test(
          mesh.name
        ),
        `unexpected mesh ${mesh.name}`
      ).toBe(true);
      checkedMeshes++;

      for (const [x, y, z] of worldVertices(mesh)) {
        expect(Number.isFinite(y)).toBe(true);
        const contact = y - heightAt(x, z);
        expect(contact, `${mesh.name} at ${x},${z}`).toBeGreaterThan(
          MIN_CONTACT
        );
        expect(contact, `${mesh.name} at ${x},${z}`).toBeLessThan(MAX_CONTACT);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }

    expect(checkedMeshes).toBeGreaterThan(0);
    // The world carries real relief, so the check above proves conformity on
    // slopes rather than on a flat plane.
    expect(maxY - minY).toBeGreaterThan(1);
  });

  it("holds bridge decks on the bank-to-bank chord over the water", () => {
    const { group, layout } = builtGroup(SEED);
    const bridges = layout.segments.filter(
      (segment) => segment.kind === "bridge"
    );
    expect(bridges.length).toBeGreaterThan(0);

    const meshes = new Map(
      group.children.map((c) => [(c as THREE.Mesh).name, c as THREE.Mesh])
    );

    for (const bridge of bridges) {
      const mesh = meshes.get(`segment-${bridge.id}`);
      expect(mesh, `bridge ${bridge.id} rendered`).toBeDefined();

      const from = bridge.fromPosition;
      const to = bridge.toPosition;
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const length = Math.hypot(dx, dz);
      // Row count mirrors the renderer's subdivision bound.
      const rows = Math.max(1, Math.ceil(length / 2));
      const deckVertices = (rows + 1) * 3;

      const positions = mesh!.geometry.getAttribute("position");
      expect(positions.count).toBeGreaterThan(deckVertices);

      for (let k = 0; k <= rows; k++) {
        // Centre column of each deck row sits exactly on the chord.
        const idx = k * 3 + 1;
        const x = positions.getX(idx);
        const y = positions.getY(idx);
        const z = positions.getZ(idx);
        const t =
          Math.abs(dx) >= Math.abs(dz) ? (x - from.x) / dx : (z - from.z) / dz;
        const expectedY = from.y + (to.y - from.y) * t + 0.02;
        expect(y, `bridge ${bridge.id} row ${k}`).toBeCloseTo(expectedY, 3);
      }

      // Nothing in the span dips below the lower bank beyond the skirt hang.
      let lowest = Number.POSITIVE_INFINITY;
      for (let i = 0; i < positions.count; i++) {
        lowest = Math.min(lowest, positions.getY(i));
      }
      expect(lowest).toBeGreaterThanOrEqual(Math.min(from.y, to.y) - 0.6);
    }
  });

  it("rebuilds byte-identical geometry for identical inputs", () => {
    const snapshotOf = (): Snapshot[] => {
      const { group } = builtGroup(SEED);
      return group.children.map((child) => {
        const mesh = child as THREE.Mesh;
        return {
          name: mesh.name,
          positions: Array.from(mesh.geometry.getAttribute("position").array),
        };
      });
    };

    const first = snapshotOf();
    const second = snapshotOf();
    expect(first.length).toBeGreaterThan(0);
    expect(second).toEqual(first);
  });
});
