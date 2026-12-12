import { describe, it, expect } from "vitest";
import defaultCity from "../../src/world/generation/definitions/default-city.json";
import type { WorldDefinition } from "../../src/world/generation/types.js";
import {
  generateCity,
  toNavGraph,
} from "../../src/world/generation/generate.js";
import {
  allowsPlacement,
  buildingFootprint,
  footprintsOverlap,
  footprintBox,
  institutionLimit,
  MIN_INSTITUTION_SEPARATION,
  type PlacementRecord,
} from "../../src/world/generation/placement.js";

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

    // The hierarchical network keeps a road node at every grid intersection
    // and may add bridge banks, subdivisions, and sidewalk points on top, so
    // the road-node count has a floor rather than an exact value; every
    // building still gets its entry and exit connection.
    const baseRoadNodes = definition.grid.rows * definition.grid.columns;
    expect(
      graph.nodes.filter((n) => n.kind === "road").length
    ).toBeGreaterThanOrEqual(baseRoadNodes);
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

  it("never overlaps two building footprints, across seeds", () => {
    for (let seed = 1; seed <= 24; seed++) {
      const city = generateCity(seed, definition);
      expect(
        city.buildings.length,
        `seed ${seed} placed nothing`
      ).toBeGreaterThan(0);
      const boxes = city.buildings.map((building) =>
        footprintBox(building.position, building.type, building.orientation)
      );
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          expect(
            footprintsOverlap(boxes[i], boxes[j], 0),
            `seed ${seed}: buildings ${city.buildings[i].id} and ${city.buildings[j].id} overlap`
          ).toBe(false);
        }
      }
    }
  });

  it("keeps every footprint inside its block bounds", () => {
    for (let seed = 1; seed <= 8; seed++) {
      const city = generateCity(seed, definition);
      for (const building of city.buildings) {
        const blockId = building.id
          .replace(/^building-/, "")
          .replace(/-\d+$/, "");
        const block = city.blocks.find(
          (candidate) => `${candidate.row}-${candidate.column}` === blockId
        );
        expect(block, `${building.id} has no block`).toBeDefined();
        if (block === undefined) continue;
        const box = footprintBox(
          building.position,
          building.type,
          building.orientation
        );
        expect(box.minX).toBeGreaterThanOrEqual(block.minX);
        expect(box.maxX).toBeLessThanOrEqual(block.maxX);
        expect(box.minZ).toBeGreaterThanOrEqual(block.minZ);
        expect(box.maxZ).toBeLessThanOrEqual(block.maxZ);
      }
    }
  });

  it("faces every building along a cardinal option, varied across a district", () => {
    const quarterTurn = Math.PI / 2;
    let diverseDistrictsSeen = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const city = generateCity(seed, definition);
      for (const building of city.buildings) {
        // Orientation is one of the four facade-facing quarter turns.
        const turns = building.orientation / quarterTurn;
        expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-9);
      }
      const byDistrict = new Map<string, number[]>();
      for (const building of city.buildings) {
        const orientations = byDistrict.get(building.districtId) ?? [];
        orientations.push(building.orientation);
        byDistrict.set(building.districtId, orientations);
      }
      for (const orientations of byDistrict.values()) {
        if (orientations.length < 4) continue;
        expect(
          new Set(orientations).size,
          `seed ${seed} placed ${orientations.length} buildings facing one way`
        ).toBeGreaterThanOrEqual(2);
        diverseDistrictsSeen++;
      }
    }
    expect(diverseDistrictsSeen).toBeGreaterThan(0);
  });

  it("places at most one medical facility per generated city", () => {
    const limit = institutionLimit("medical") ?? 1;
    expect(limit).toBe(1);
    const seenPositions = new Set<string>();
    for (let seed = 1; seed <= 24; seed++) {
      const city = generateCity(seed, definition);
      const medical = city.buildings.filter(
        (building) => building.type === "medical"
      );
      expect(
        medical.length,
        `seed ${seed} duplicated medical`
      ).toBeLessThanOrEqual(limit);
      // No two placements ever share the same position, whatever their kind.
      for (const building of city.buildings) {
        const key = `${building.position.x}:${building.position.z}`;
        expect(
          seenPositions.has(key),
          `seed ${seed}: ${building.id} stacks on another placement`
        ).toBe(false);
        seenPositions.add(key);
      }
      // Any extra copies of a capped kind, should a future definition allow
      // them, still respect the different-block and minimum-separation rule.
      for (const copy of medical) {
        const others = city.buildings.filter(
          (building) => building.type === copy.type && building.id !== copy.id
        );
        for (const other of others) {
          const blockOf = (id: string) => id.replace(/-\d+$/, "");
          expect(blockOf(other.id)).not.toBe(blockOf(copy.id));
          expect(
            Math.hypot(
              other.position.x - copy.position.x,
              other.position.z - copy.position.z
            )
          ).toBeGreaterThanOrEqual(MIN_INSTITUTION_SEPARATION);
        }
      }
    }
  });

  it("applies institution uniqueness to candidates before placement", () => {
    const first: PlacementRecord = {
      type: "medical",
      x: 0,
      z: 0,
      blockRow: 0,
      blockColumn: 0,
    };
    const placed = [first];
    // Ordinary kinds carry no uniqueness constraint.
    expect(
      allowsPlacement(
        { type: "house", x: 0, z: 0, blockRow: 0, blockColumn: 0 },
        placed
      )
    ).toBe(true);
    // The medical cap admits exactly one copy per city.
    expect(
      allowsPlacement(
        { type: "medical", x: 120, z: 0, blockRow: 2, blockColumn: 2 },
        placed
      )
    ).toBe(false);
    expect(allowsPlacement(first, [])).toBe(true);
  });

  it("grows footprints conservatively for unknown kinds", () => {
    const known = buildingFootprint("house");
    const unknown = buildingFootprint("plaza-something-new");
    expect(unknown.width).toBeGreaterThanOrEqual(known.width);
    expect(unknown.depth).toBeGreaterThanOrEqual(known.depth);
  });
});
