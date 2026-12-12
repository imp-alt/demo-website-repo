import * as THREE from "three";
import {
  ACCENT_METALNESS,
  ACCENT_ROUGHNESS,
  ACCENT_WINDOW,
} from "../palette.js";
import type { TerrainData } from "../../world/terrain/types.js";

/** Height of the water sheet above its river-bed cell centre, in metres. */
const WATER_SURFACE_LIFT = 0.25;

/** Opacity of the water sheet: rivers read as water, beds stay faintly visible. */
const WATER_OPACITY = 0.82;

/** A water surface handle: the merged mesh plus how many cells it covers. */
export interface WaterSurface {
  /** The single translucent mesh, named "terrain-water". */
  readonly mesh: THREE.Mesh;
  /** Number of water-biome cells the surface was built from. */
  readonly cellCount: number;
}

/**
 * Builds one merged water surface over every water-biome cell: a flat sheet
 * per cell lifted slightly above the carved river bed, drawn with one shared
 * translucent low-roughness material so the rivers catch a sheen without any
 * per-frame animation cost. Flatland data has no water cells and yields null.
 */
export function buildWaterSurface(data: TerrainData): WaterSurface | null {
  const { originX, originZ, cellSize, heights, biomes } = data;

  const waterCells: Array<[number, number]> = [];
  for (let row = 0; row < data.rows; row++) {
    for (let col = 0; col < data.columns; col++) {
      if (biomes[row][col] === "water") {
        waterCells.push([row, col]);
      }
    }
  }
  if (waterCells.length === 0) {
    return null;
  }

  // Four vertices and two triangles per cell, merged into one geometry: the
  // whole river network costs a single draw call regardless of its length.
  const positions = new Float32Array(waterCells.length * 4 * 3);
  const indices = new Uint32Array(waterCells.length * 6);

  waterCells.forEach(([row, col], cell) => {
    const x0 = originX + col * cellSize;
    const z0 = originZ + row * cellSize;
    const x1 = x0 + cellSize;
    const z1 = z0 + cellSize;
    const y = heights[row][col] + WATER_SURFACE_LIFT;

    const base = cell * 4;
    const put = (vertex: number, x: number, z: number): void => {
      positions[(base + vertex) * 3] = x;
      positions[(base + vertex) * 3 + 1] = y;
      positions[(base + vertex) * 3 + 2] = z;
    };
    // Wound counter-clockwise seen from above, matching the terrain mesh.
    put(0, x0, z1);
    put(1, x1, z1);
    put(2, x0, z0);
    put(3, x1, z0);

    const indexBase = cell * 6;
    indices[indexBase] = base;
    indices[indexBase + 1] = base + 2;
    indices[indexBase + 2] = base + 1;
    indices[indexBase + 3] = base + 1;
    indices[indexBase + 4] = base + 2;
    indices[indexBase + 5] = base + 3;
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    color: ACCENT_WINDOW,
    roughness: ACCENT_ROUGHNESS,
    metalness: ACCENT_METALNESS,
    transparent: true,
    opacity: WATER_OPACITY,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "terrain-water";
  mesh.receiveShadow = false;
  return { mesh, cellCount: waterCells.length };
}
