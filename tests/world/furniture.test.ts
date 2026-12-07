import { describe, it, expect } from "vitest";
import * as THREE from "three";
import type {
  RoadLayout,
  RoadSegment,
  Intersection,
  Crossing,
} from "../../src/world/roads-types.js";
import type { FurnitureKind } from "../../src/world/furniture/furniture-types.js";
import { placeStreetFurniture } from "../../src/world/furniture/furniture-placement.js";
import { buildStreetFurniture } from "../../src/world/furniture/furniture.js";
import { createFurnitureParts } from "../../src/world/furniture/furniture-geometry.js";
import { GEOMETRY_REUSE_RULES } from "../../src/render/geometry-conventions.js";

const ROAD_WIDTH = 4;

function makeSegment(id: string, fromZ: number, toZ: number): RoadSegment {
  return {
    id,
    fromNodeId: `${id}-from`,
    toNodeId: `${id}-to`,
    fromPosition: { x: 0, y: 0, z: fromZ },
    toPosition: { x: 0, y: 0, z: toZ },
    width: ROAD_WIDTH,
  };
}

function makeLayout(
  segments: RoadSegment[],
  intersections: Intersection[] = [],
  crossings: Crossing[] = []
): RoadLayout {
  return { segments, intersections, pavements: [], crossings };
}

function distanceToSegmentXZ(px: number, pz: number, seg: RoadSegment): number {
  const fx = seg.fromPosition.x;
  const fz = seg.fromPosition.z;
  const tx = seg.toPosition.x;
  const tz = seg.toPosition.z;
  const dx = tx - fx;
  const dz = tz - fz;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-12) return Math.hypot(px - fx, pz - fz);
  let t = ((px - fx) * dx + (pz - fz) * dz) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (fx + t * dx), pz - (fz + t * dz));
}

describe("placeStreetFurniture", () => {
  const layout = makeLayout([makeSegment("seg-1", 0, 20)]);

  it("is deterministic for a given seed", () => {
    expect(placeStreetFurniture(layout, 42)).toEqual(
      placeStreetFurniture(layout, 42)
    );
  });

  it("varies with the seed", () => {
    expect(placeStreetFurniture(layout, 1)).not.toEqual(
      placeStreetFurniture(layout, 2)
    );
  });

  it("never places furniture inside an intersection or crossing exclusion zone", () => {
    // A crossing road through the origin, with an intersection and a crossing.
    const crossLayout = makeLayout(
      [makeSegment("seg-1", -20, 20)],
      [
        {
          id: "int-1",
          position: { x: 0, y: 0, z: 0 },
          connectedEdgeIds: [],
          width: ROAD_WIDTH,
        },
      ],
      [
        {
          id: "cross-1",
          position: { x: 0, y: 0, z: 10 },
          direction: "x",
          stripeCount: 5,
          width: ROAD_WIDTH,
        },
      ]
    );

    for (const seed of [1, 7, 99, 20250214]) {
      for (const placement of placeStreetFurniture(crossLayout, seed)
        .placements) {
        const dx = Math.abs(placement.position.x);
        const dz = Math.abs(placement.position.z);
        // Intersection half-width 2 plus margin: at least one axis clear.
        expect(Math.max(dx, dz)).toBeGreaterThanOrEqual(3);
        // Crossing at z=10: clear of its stripes plus margin.
        expect(
          Math.hypot(placement.position.x, placement.position.z - 10)
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("lines every road segment with at least one placement", () => {
    const multi = makeLayout([
      makeSegment("seg-a", 0, 20),
      makeSegment("seg-b", 20, 45),
      makeSegment("seg-c", 45, 70),
    ]);
    const { placements } = placeStreetFurniture(multi, 5);
    for (const segment of multi.segments) {
      const near = placements.filter(
        (p) => distanceToSegmentXZ(p.position.x, p.position.z, segment) < 8
      );
      expect(near.length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("buildStreetFurniture", () => {
  it("adds a named group to the scene", () => {
    const scene = new THREE.Scene();
    const group = buildStreetFurniture(
      scene,
      makeLayout([makeSegment("seg-1", 0, 20)]),
      42
    );
    expect(group.name).toBe("street-furniture");
    expect(scene.children).toContain(group);
  });

  it("uses InstancedMesh once a kind reaches the instance threshold", () => {
    // 110 units gives 22 slots; streetlights on every even slot = 11 >= 10.
    const scene = new THREE.Scene();
    const layout = makeLayout([makeSegment("seg-long", 0, 110)]);
    const { placements } = placeStreetFurniture(layout, 3);
    const streetlights = placements.filter(
      (p) => p.kind === "streetlight"
    ).length;
    expect(streetlights).toBeGreaterThanOrEqual(
      GEOMETRY_REUSE_RULES.instanceThreshold
    );

    const group = buildStreetFurniture(scene, layout, 3);
    const instanced = group.children.filter(
      (child): child is THREE.InstancedMesh =>
        child instanceof THREE.InstancedMesh
    );
    expect(instanced.length).toBeGreaterThan(0);
  });

  it("shares geometry across meshes below the instance threshold", () => {
    const scene = new THREE.Scene();
    const layout = makeLayout([makeSegment("seg-1", 0, 20)]);
    const group = buildStreetFurniture(scene, layout, 42);

    const instanced = group.children.filter(
      (child) => child instanceof THREE.InstancedMesh
    );
    expect(instanced).toHaveLength(0);

    const meshes = group.children.filter(
      (child): child is THREE.Mesh => child instanceof THREE.Mesh
    );
    expect(meshes.length).toBeGreaterThan(0);
    const geometries = new Set(meshes.map((m) => m.geometry));
    // More meshes than distinct geometries proves geometry reuse.
    expect(meshes.length).toBeGreaterThan(geometries.size);
  });
});

describe("furniture palette compliance (no gray cubes)", () => {
  const kinds: FurnitureKind[] = [
    "streetlight",
    "bench",
    "sign",
    "bin",
    "fence",
  ];

  for (const kind of kinds) {
    it(`${kind} uses at least two palette colours and no pure grey`, () => {
      const parts = createFurnitureParts(kind);
      const colors = new Set<number>();
      for (const part of parts) {
        const material = part.material as THREE.MeshStandardMaterial;
        expect(material.color).toBeInstanceOf(THREE.Color);
        const { r, g, b } = material.color;
        // Pure neutral grey would have r === g === b.
        expect(r === g && g === b).toBe(false);
        colors.add(material.color.getHex());
      }
      expect(colors.size).toBeGreaterThanOrEqual(2);
    });
  }
});
