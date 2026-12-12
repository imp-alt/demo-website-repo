import * as THREE from "three";
import {
  GROUND_METALNESS,
  GROUND_ROUGHNESS,
  ROAD_SURFACE,
  VEGETATION_FOLIAGE,
  VEGETATION_ROUGHNESS,
  VEGETATION_TRUNK,
} from "../palette.js";
import type { TerrainData, TerrainQueries } from "../../world/terrain/types.js";
import { createRng } from "../../world/generation/rng.js";

/** Chance a woods cell sprouts a tree; the scatter stays deterministic per seed. */
const TREE_DENSITY = 0.3;
/** Chance a hills cell gains a rock. */
const ROCK_DENSITY = 0.12;

/**
 * Metres every prop base sinks below its queried ground height. The rendered
 * mesh interpolates between lattice vertices while props sample the bilinear
 * surface between cell centres, so an exact rest can hover a hair above the
 * triangles on sloped ground; sinking the base hides that seam at diorama
 * scale without visibly burying trunks or rocks.
 */
const PROP_SINK = 0.12;

/** Labelled RNG streams so scatter layout depends on the world seed alone. */
const TREE_STREAM = "render:terrain-scatter:trees";
const ROCK_STREAM = "render:terrain-scatter:rocks";

/** Options for the biome scatter props. */
export interface ScatterOptions {
  /** World seed; the same seed always lays out the same props. */
  readonly seed: number;
  /**
   * True when no prop may stand at a world position — callers feed it the
   * building footprints and road corridors so scatter never pierces the
   * built city.
   */
  readonly isBlocked?: (x: number, z: number) => boolean;
}

/** How many props each kind produced; zero kinds produce no mesh at all. */
export interface ScatterCounts {
  readonly trees: number;
  readonly rocks: number;
}

/** The scatter handle: one group holding only instanced meshes, plus counts. */
export interface TerrainScatter {
  readonly group: THREE.Group;
  readonly counts: ScatterCounts;
}

interface PropPlacement {
  readonly x: number;
  readonly z: number;
  readonly scale: number;
  readonly rotationY: number;
}

/**
 * Scatters trees over woods cells and rocks over hills cells, deterministically
 * from the world seed: cells are visited row-major and every random draw comes
 * from a labelled stream, so one seed always reproduces an identical layout.
 * Each kind draws through ONE InstancedMesh per geometry part — thousands of
 * props cost a handful of draw calls and never one mesh per object.
 */
export function buildScatter(
  data: TerrainData,
  queries: TerrainQueries,
  options: ScatterOptions
): TerrainScatter {
  const group = new THREE.Group();
  group.name = "terrain-scatter";

  const trees = collectPlacements(
    data,
    "woods",
    TREE_DENSITY,
    options.seed,
    TREE_STREAM,
    options.isBlocked
  );
  const rocks = collectPlacements(
    data,
    "hills",
    ROCK_DENSITY,
    options.seed,
    ROCK_STREAM,
    options.isBlocked
  );

  // A tree is two parts sharing one transform chain: trunk and canopy each
  // draw as their own InstancedMesh over the same placements.
  const trunkParts = createTreeParts();
  if (trees.length > 0) {
    addInstancedParts(group, trunkParts.trunk, trees, queries, "tree-trunks");
    addInstancedParts(
      group,
      trunkParts.canopy,
      trees,
      queries,
      "tree-canopies"
    );
  }
  if (rocks.length > 0) {
    addInstancedParts(group, createRockPart(), rocks, queries, "rocks");
  }

  return { group, counts: { trees: trees.length, rocks: rocks.length } };
}

/** Walks one biome's cells, keeping a seeded fraction as jittered placements. */
function collectPlacements(
  data: TerrainData,
  biome: "woods" | "hills",
  density: number,
  seed: number,
  stream: string,
  isBlocked: ((x: number, z: number) => boolean) | undefined
): PropPlacement[] {
  const rand = createRng(seed, stream);
  const placements: PropPlacement[] = [];

  for (let row = 0; row < data.rows; row++) {
    for (let col = 0; col < data.columns; col++) {
      if (data.biomes[row][col] !== biome) {
        continue;
      }
      // Every eligible cell rolls the dice on its own stream position, so
      // which cells sprout depends only on the seed and the biome layout.
      if (rand.next() >= density) {
        continue;
      }
      const x = data.originX + (col + rand.next()) * data.cellSize;
      const z = data.originZ + (row + rand.next()) * data.cellSize;
      const scale = 0.7 + rand.next() * 0.8;
      const rotationY = rand.next() * Math.PI * 2;
      // Draws stay stream-aligned even for blocked cells: skipping must never
      // shift the layout of the props that survive.
      if (isBlocked?.(x, z)) {
        continue;
      }
      placements.push({ x, z, scale, rotationY });
    }
  }
  return placements;
}

interface InstancedPart {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
  readonly local: THREE.Matrix4;
}

/** Trunk and canopy geometries for a scatter tree, mirroring street trees. */
function createTreeParts(): { trunk: InstancedPart; canopy: InstancedPart } {
  const trunkMaterial = new THREE.MeshStandardMaterial({
    color: VEGETATION_TRUNK,
    roughness: VEGETATION_ROUGHNESS,
    metalness: 0,
  });
  const canopyColor = new THREE.Color(VEGETATION_FOLIAGE).multiplyScalar(0.85);
  const canopyMaterial = new THREE.MeshStandardMaterial({
    color: canopyColor,
    roughness: VEGETATION_ROUGHNESS,
    metalness: 0,
  });
  return {
    trunk: {
      geometry: new THREE.CylinderGeometry(0.18, 0.28, 1.6, 6),
      material: trunkMaterial,
      local: new THREE.Matrix4().makeTranslation(0, 0.8, 0),
    },
    canopy: {
      geometry: new THREE.ConeGeometry(1.1, 2.6, 6),
      material: canopyMaterial,
      local: new THREE.Matrix4().makeTranslation(0, 2.6, 0),
    },
  };
}

/** One faceted rock for hills cells, tinted from the warm asphalt token. */
function createRockPart(): InstancedPart {
  const rockColor = new THREE.Color(ROAD_SURFACE).lerp(
    new THREE.Color(VEGETATION_TRUNK),
    0.4
  );
  return {
    geometry: new THREE.DodecahedronGeometry(0.6, 0),
    material: new THREE.MeshStandardMaterial({
      color: rockColor,
      roughness: GROUND_ROUGHNESS,
      metalness: GROUND_METALNESS,
    }),
    local: new THREE.Matrix4().makeTranslation(0, 0.3, 0),
  };
}

/** Writes every placement into one InstancedMesh per part at terrain height. */
function addInstancedParts(
  group: THREE.Group,
  part: InstancedPart,
  placements: readonly PropPlacement[],
  queries: TerrainQueries,
  name: string
): void {
  const mesh = new THREE.InstancedMesh(
    part.geometry,
    part.material,
    placements.length
  );
  mesh.name = `terrain-scatter-${name}`;

  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const axis = new THREE.Vector3(0, 1, 0);
  const scale = new THREE.Vector3();
  const world = new THREE.Matrix4();
  const instance = new THREE.Matrix4();

  placements.forEach((placement, index) => {
    // Height comes from the same bilinear query every other elevation
    // consumer uses, sunk slightly so the base never hovers above the
    // rendered triangles on sloped ground.
    position.set(
      placement.x,
      queries.heightAt(placement.x, placement.z) - PROP_SINK,
      placement.z
    );
    quaternion.setFromAxisAngle(axis, placement.rotationY);
    scale.setScalar(placement.scale);
    world.compose(position, quaternion, scale);
    instance.copy(world).multiply(part.local);
    mesh.setMatrixAt(index, instance);
  });
  mesh.instanceMatrix.needsUpdate = true;
  // Instances span the whole map, far beyond the base geometry's bounding
  // sphere; computing the instanced bounds keeps frustum culling honest.
  mesh.computeBoundingSphere();
  // Scatter never casts shadows: thousands of shadow-casting instances would
  // double instanced rasterization every frame for foliage seen from afar.
  mesh.castShadow = false;
  group.add(mesh);
}
