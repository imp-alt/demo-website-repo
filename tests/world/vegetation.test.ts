import { describe, it, expect } from "vitest";
import * as THREE from "three";
import type {
  RoadLayout,
  RoadSegment,
  Intersection,
  Crossing,
} from "../../src/world/roads-types.js";
import { placeVegetation } from "../../src/world/vegetation/vegetation-placement.js";
import { buildVegetation } from "../../src/world/vegetation/vegetation.js";
import { createVegetationParts } from "../../src/world/vegetation/vegetation-geometry.js";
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

describe("placeVegetation", () => {
  const layout = makeLayout([makeSegment("seg-1", 0, 20)]);

  it("is deterministic for a given seed", () => {
    expect(placeVegetation(layout, 42)).toEqual(placeVegetation(layout, 42));
  });

  it("varies with the seed", () => {
    expect(placeVegetation(layout, 1)).not.toEqual(placeVegetation(layout, 2));
  });

  it("never places vegetation on road surfaces, intersections, or crossings", () => {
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

    for (const seed of [1, 7, 99, 777001]) {
      for (const placement of placeVegetation(crossLayout, seed).placements) {
        const { x, z } = placement.position;
        // Never on the road surface itself (the segment runs along z at x=0,
        // half-width 2), so vegetation always stands off the asphalt.
        expect(Math.abs(x)).toBeGreaterThanOrEqual(2);
        // Intersection exclusion square: half-width 2 + margin 1.2.
        const inIntersection = Math.abs(x) < 3.2 && Math.abs(z) < 3.2;
        expect(inIntersection).toBe(false);
        // Crossing exclusion zone: radius 2 + margin 1.2 around (0, 10).
        const inCrossing = Math.hypot(x, z - 10) < 3.2;
        expect(inCrossing).toBe(false);
      }
    }
  });

  it("gives every road segment at least one tree", () => {
    const multi = makeLayout([
      makeSegment("seg-a", 0, 20),
      makeSegment("seg-b", 20, 45),
      makeSegment("seg-c", 45, 70),
    ]);
    const { placements } = placeVegetation(multi, 5);
    for (const segment of multi.segments) {
      const near = placements.filter(
        (p) =>
          p.kind === "tree" &&
          distanceToSegmentXZ(p.position.x, p.position.z, segment) < 10
      );
      expect(near.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("places bushes near intersections when they exist", () => {
    const withIntersection = makeLayout(
      [makeSegment("seg-1", -20, 20)],
      [
        {
          id: "int-1",
          position: { x: 0, y: 0, z: 0 },
          connectedEdgeIds: [],
          width: ROAD_WIDTH,
        },
      ]
    );
    const { placements } = placeVegetation(withIntersection, 11);
    const nearIntersection = placements.filter(
      (p) => p.kind === "bush" && Math.hypot(p.position.x, p.position.z) < 8
    );
    expect(nearIntersection.length).toBeGreaterThanOrEqual(1);
  });
});

describe("buildVegetation", () => {
  it("adds a named group to the scene", () => {
    const scene = new THREE.Scene();
    const group = buildVegetation(
      scene,
      makeLayout([makeSegment("seg-1", 0, 20)]),
      42
    );
    expect(group.name).toBe("vegetation");
    expect(scene.children).toContain(group);
  });

  it("uses InstancedMesh once a kind reaches the instance threshold", () => {
    // 90 units gives 11 tree slots, above the threshold of 10.
    const scene = new THREE.Scene();
    const layout = makeLayout([makeSegment("seg-long", 0, 90)]);
    const { placements } = placeVegetation(layout, 3);
    const trees = placements.filter((p) => p.kind === "tree").length;
    expect(trees).toBeGreaterThanOrEqual(
      GEOMETRY_REUSE_RULES.instanceThreshold
    );

    const group = buildVegetation(scene, layout, 3);
    const instanced = group.children.filter(
      (child): child is THREE.InstancedMesh =>
        child instanceof THREE.InstancedMesh
    );
    expect(instanced.length).toBeGreaterThan(0);
  });

  it("shares geometry across meshes below the instance threshold", () => {
    const scene = new THREE.Scene();
    const layout = makeLayout([makeSegment("seg-1", 0, 20)]);
    const group = buildVegetation(scene, layout, 42);

    const instanced = group.children.filter(
      (child) => child instanceof THREE.InstancedMesh
    );
    expect(instanced).toHaveLength(0);

    const meshes = group.children.filter(
      (child): child is THREE.Mesh => child instanceof THREE.Mesh
    );
    expect(meshes.length).toBeGreaterThan(0);
    const geometries = new Set(meshes.map((m) => m.geometry));
    expect(meshes.length).toBeGreaterThan(geometries.size);
  });
});

describe("vegetation palette compliance (no gray cubes)", () => {
  it("trees use at least two palette colours and no pure grey", () => {
    const parts = createVegetationParts("tree");
    const colors = new Set<number>();
    for (const part of parts) {
      const material = part.material as THREE.MeshStandardMaterial;
      const { r, g, b } = material.color;
      expect(r === g && g === b).toBe(false);
      colors.add(material.color.getHex());
    }
    expect(colors.size).toBeGreaterThanOrEqual(2);
  });

  it("bushes use at least two palette colours and no pure grey", () => {
    const parts = createVegetationParts("bush");
    const colors = new Set<number>();
    for (const part of parts) {
      const material = part.material as THREE.MeshStandardMaterial;
      const { r, g, b } = material.color;
      expect(r === g && g === b).toBe(false);
      colors.add(material.color.getHex());
    }
    expect(colors.size).toBeGreaterThanOrEqual(2);
  });
});
