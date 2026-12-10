import { describe, it, expect } from "vitest";
import defaultCity from "../../src/world/generation/definitions/default-city.json";
import type { WorldDefinition } from "../../src/world/generation/types.js";
import {
  generateCity,
  toNavGraph,
} from "../../src/world/generation/generate.js";

const definition = defaultCity as unknown as WorldDefinition;

describe("generateCity", () => {
  it("produces the same city for the same seed", () => {
    const first = generateCity(1234, definition);
    const second = generateCity(1234, definition);
    expect(second).toEqual(first);
    // A regenerated navigation graph must match too, since renderers and
    // pathfinding consume the graph rather than the raw layout.
    expect(toNavGraph(second)).toEqual(toNavGraph(first));
  });

  it("produces different cities for different seeds", () => {
    const one = generateCity(1, definition);
    const two = generateCity(2, definition);
    expect(two).not.toEqual(one);
    // Road geometry alone already diverges: seeded jitter moves every line.
    expect(two.roadNodes).not.toEqual(one.roadNodes);
    expect(two.buildings).not.toEqual(one.buildings);
  });

  it("builds a navigation graph whose edges reference existing nodes", () => {
    const city = generateCity(7, definition);
    const graph = toNavGraph(city);

    const nodeIds = new Set(graph.nodes.map((n) => n.id));
    expect(nodeIds.size).toBe(graph.nodes.length);
    for (const edge of graph.edges) {
      expect(nodeIds.has(edge.from)).toBe(true);
      expect(nodeIds.has(edge.to)).toBe(true);
    }

    // The grid contributes rows × columns road nodes plus a door pair per
    // building, and every building gets an entry and an exit connection.
    const expectedRoadNodes = definition.grid.rows * definition.grid.columns;
    expect(graph.nodes.filter((n) => n.kind === "road")).toHaveLength(
      expectedRoadNodes
    );
    for (const building of city.buildings) {
      expect(nodeIds.has(`${building.id}-entry`)).toBe(true);
      expect(nodeIds.has(`${building.id}-exit`)).toBe(true);
    }
  });

  it("places every building inside the map and inside its district", () => {
    const city = generateCity(99, definition);
    const halfWidth = definition.map.width / 2;
    const halfDepth = definition.map.depth / 2;
    const districtIds = new Set(city.districts.map((d) => d.id));
    expect(city.buildings.length).toBeGreaterThan(0);

    for (const building of city.buildings) {
      expect(Math.abs(building.position.x)).toBeLessThanOrEqual(halfWidth);
      expect(Math.abs(building.position.z)).toBeLessThanOrEqual(halfDepth);
      expect(districtIds.has(building.districtId)).toBe(true);

      const district = city.districts.find((d) => d.id === building.districtId);
      expect(district).toBeDefined();
      if (district !== undefined) {
        expect(building.position.x).toBeGreaterThanOrEqual(
          district.bounds.minX
        );
        expect(building.position.x).toBeLessThanOrEqual(district.bounds.maxX);
        expect(building.position.z).toBeGreaterThanOrEqual(
          district.bounds.minZ
        );
        expect(building.position.z).toBeLessThanOrEqual(district.bounds.maxZ);
      }

      const allowed = definition.districts.find(
        (d) => d.id === building.districtId
      );
      expect(allowed?.buildingTypes).toContain(building.type);
    }
  });

  it("covers every declared district with at least one block", () => {
    const city = generateCity(5, definition);
    const covered = new Set(city.blocks.map((b) => b.districtId));
    for (const district of definition.districts) {
      expect(covered.has(district.id)).toBe(true);
    }
  });

  it("refuses invalid seeds and definitions without generating anything", () => {
    expect(() => generateCity(1.5, definition)).toThrow(/integer seed/);
    expect(() => generateCity(Number.NaN, definition)).toThrow(/integer seed/);
    expect(() => generateCity(42, { ...definition, districts: [] })).toThrow(
      /at least one district/
    );
    expect(() =>
      generateCity(42, {
        ...definition,
        grid: { ...definition.grid, roadWidth: definition.grid.blockSize },
      })
    ).toThrow(/roadWidth/);
  });
});
