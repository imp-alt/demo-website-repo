import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildTerrain } from "../../src/render/terrain/index.js";
import { CitizenCrowdRenderer } from "../../src/render/crowd.js";
import { createCitizen } from "../../src/sim/citizen.js";
import {
  createFlatTerrain,
  createTerrainQueries,
  generateTerrain,
} from "../../src/world/terrain/index.js";
import type { TerrainData } from "../../src/world/terrain/types.js";

/** Extent matching the live scale city, so scatter counts read at true scale. */
const EXTENT = { width: 480, depth: 480 };
const SEED = 424242;

function queriesOf(data: TerrainData) {
  return createTerrainQueries(data);
}

/** Every mesh under a root, tagged instanced or plain. */
function meshesUnder(root: THREE.Object3D): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) {
      found.push(node as THREE.Mesh);
    }
  });
  return found;
}

describe("terrain mesh", () => {
  it("renders one continuous mesh whose vertices follow heightAt", () => {
    const data = generateTerrain(SEED, EXTENT);
    const queries = queriesOf(data);
    const scene = new THREE.Scene();
    const handles = buildTerrain(scene, data, queries, {
      side: EXTENT.width,
      seed: SEED,
    });

    const mesh = handles.group.getObjectByName("terrain-mesh") as
      THREE.Mesh | undefined;
    expect(mesh, "terrain mesh exists").toBeDefined();

    const positions = mesh!.geometry.getAttribute("position");
    const verticesPerSide = data.columns + 1;
    expect(positions.count).toBe(verticesPerSide * verticesPerSide);

    // One shared-vertex quad per cell: a continuous surface cannot crack.
    expect(mesh!.geometry.getIndex()!.count).toBe(6 * data.columns * data.rows);

    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i);
      const y = positions.getY(i);
      const z = positions.getZ(i);
      expect(Number.isFinite(y), `vertex ${i} stays finite`).toBe(true);
      // Vertices sit on the query surface every consumer shares (the
      // attribute stores float32, so compare at its precision).
      expect(y).toBeCloseTo(queries.heightAt(x, z), 5);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    // The seeded world carries real relief, not a flat plane.
    expect(maxY - minY).toBeGreaterThan(5);

    handles.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it("keeps flatland worlds flat", () => {
    const data = createFlatTerrain(EXTENT);
    const scene = new THREE.Scene();
    const handles = buildTerrain(scene, data, queriesOf(data), {
      side: EXTENT.width,
      seed: 0,
    });

    const mesh = handles.group.getObjectByName("terrain-mesh") as THREE.Mesh;
    const positions = mesh.geometry.getAttribute("position");
    for (let i = 0; i < positions.count; i++) {
      expect(positions.getY(i)).toBe(0);
    }
    expect(handles.waterCells).toBe(0);
    expect(handles.scatter.trees).toBe(0);
    expect(handles.scatter.rocks).toBe(0);
    // No water sheet and no prop meshes on a flat world.
    expect(handles.group.getObjectByName("terrain-water")).toBeUndefined();
    const scatter = handles.group.getObjectByName("terrain-scatter")!;
    expect(scatter.children).toHaveLength(0);
  });
});

describe("terrain water", () => {
  it("covers exactly the water-biome cells in one merged mesh", () => {
    const data = generateTerrain(SEED, EXTENT);
    const expectedWater = data.biomes
      .flat()
      .filter((biome) => biome === "water").length;
    expect(expectedWater).toBeGreaterThan(0);

    const scene = new THREE.Scene();
    const handles = buildTerrain(scene, data, queriesOf(data), {
      side: EXTENT.width,
      seed: SEED,
    });

    expect(handles.waterCells).toBe(expectedWater);
    const water = handles.group.getObjectByName("terrain-water") as
      THREE.Mesh | undefined;
    expect(water, "water mesh exists").toBeDefined();
    // Four vertices per water cell, merged into a single draw.
    expect(water!.geometry.getAttribute("position").count).toBe(
      expectedWater * 4
    );
  });
});

describe("terrain scatter", () => {
  it("draws thousands of props through instanced meshes only", () => {
    const data = generateTerrain(SEED, EXTENT);
    const scene = new THREE.Scene();
    const handles = buildTerrain(scene, data, queriesOf(data), {
      side: EXTENT.width,
      seed: SEED,
    });

    const scatter = handles.group.getObjectByName("terrain-scatter")!;
    expect(handles.scatter.trees).toBeGreaterThan(1_000);
    expect(handles.scatter.rocks).toBeGreaterThan(100);

    // Every prop part is an InstancedMesh; a per-object prop mesh anywhere
    // in the scatter would fail this.
    for (const child of scatter.children) {
      expect(child instanceof THREE.InstancedMesh).toBe(true);
      expect((child as THREE.InstancedMesh).count).toBeGreaterThan(0);
    }
    // Tree trunk + canopy and rocks: three instanced draws total.
    expect(scatter.children).toHaveLength(3);
    // Total instances across the parts reach into the thousands.
    const instances = scatter.children.reduce(
      (sum, child) => sum + (child as THREE.InstancedMesh).count,
      0
    );
    expect(instances).toBeGreaterThan(2_000);
  });

  it("reproduces the same layout for the same seed and differs across seeds", () => {
    const data = generateTerrain(SEED, EXTENT);
    const other = generateTerrain(SEED + 1, EXTENT);

    const snapshotOf = (terrain: TerrainData): number[][] => {
      const scene = new THREE.Scene();
      const handles = buildTerrain(scene, terrain, queriesOf(terrain), {
        side: EXTENT.width,
        seed: terrain.seed || SEED,
      });
      const scatter = handles.group.getObjectByName("terrain-scatter")!;
      return scatter.children.map((child) =>
        Array.from((child as THREE.InstancedMesh).instanceMatrix.array)
      );
    };

    const first = snapshotOf(data);
    const second = snapshotOf(generateTerrain(SEED, EXTENT));
    expect(second).toEqual(first);

    const different = snapshotOf(other);
    expect(different).not.toEqual(first);
  });

  it("honours the occupancy predicate for built-up cells", () => {
    const data = generateTerrain(SEED, EXTENT);
    const scene = new THREE.Scene();
    const blocked = buildTerrain(scene, data, queriesOf(data), {
      side: EXTENT.width,
      seed: SEED,
      isBlocked: () => true,
    });
    expect(blocked.scatter.trees).toBe(0);
    expect(blocked.scatter.rocks).toBe(0);
  });
});

describe("crowd on terrain", () => {
  it("rests citizens on the elevation provider when one is given", () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
    camera.position.set(0, 0, 0);
    camera.lookAt(0, 0, -1);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const citizen = createCitizen("c1", "c1", 7, { x: 0, y: 0, z: -10 });
    const scene = new THREE.Scene();
    const renderer = new CitizenCrowdRenderer(scene, [citizen], {
      elevationAt: () => 5,
    });
    renderer.update(camera, "full");

    const batch = scene.children.find(
      (child) => child instanceof THREE.InstancedMesh
    ) as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    batch.getMatrixAt(batch.count - 1, matrix);
    const position = new THREE.Vector3().setFromMatrixPosition(matrix);
    // Capsule bottom offset (0.8) plus the five metres of terrain lift.
    expect(position.y).toBeGreaterThanOrEqual(5.8);
  });
});
