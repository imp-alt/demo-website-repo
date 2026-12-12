import * as THREE from "three";
import {
  ACCENT_WINDOW,
  GROUND_GRASS,
  GROUND_METALNESS,
  GROUND_ROUGHNESS,
  ROAD_SURFACE,
  VEGETATION_FOLIAGE,
} from "../palette.js";
import type { TerrainData, TerrainQueries } from "../../world/terrain/types.js";

/** Options for the continuous terrain mesh. */
export interface TerrainMeshOptions {
  /**
   * Side length of the square the mesh covers, centred on the origin. The
   * map extent inside it reads elevations through the query surface; the
   * ring outside reads datum (0), so the skirt stays flat and meets the
   * scene's ground extent without a seam.
   */
  readonly side: number;
}

// Biome surface tints derived from palette tokens — assets never carry raw
// hex of their own, they blend the shared diorama colours.
const PLAINS_COLOR = new THREE.Color(GROUND_GRASS);
const WOODS_COLOR = new THREE.Color(VEGETATION_FOLIAGE);
const HILLS_COLOR = new THREE.Color(GROUND_GRASS).lerp(
  new THREE.Color(ROAD_SURFACE),
  0.65
);
const RIVERBED_COLOR = new THREE.Color(GROUND_GRASS).lerp(
  new THREE.Color(ACCENT_WINDOW),
  0.55
);

/** Surface tint for one biome label at a vertex; the skirt outside the map is plains green. */
function colorForBiome(biome: string | undefined): THREE.Color {
  switch (biome) {
    case "woods":
      return WOODS_COLOR;
    case "hills":
      return HILLS_COLOR;
    case "water":
      return RIVERBED_COLOR;
    default:
      return PLAINS_COLOR;
  }
}

/**
 * Builds one continuous elevation mesh over the full ground extent: a grid
 * of vertices whose heights read straight from {@link TerrainQueries.heightAt},
 * so the surface matches every other elevation consumer exactly and no cell
 * boundary can crack open. Per-vertex colours carry the biome tint; flatland
 * data simply yields a flat green plane.
 */
export function buildTerrainMesh(
  data: TerrainData,
  queries: TerrainQueries,
  options: TerrainMeshOptions
): THREE.Mesh {
  const count = Math.max(2, Math.round(options.side / data.cellSize));
  const spacing = options.side / count;
  const half = options.side / 2;
  const verticesPerSide = count + 1;

  const positions = new Float32Array(verticesPerSide * verticesPerSide * 3);
  const colors = new Float32Array(verticesPerSide * verticesPerSide * 3);
  const tint = new THREE.Color();

  for (let row = 0; row < verticesPerSide; row++) {
    const z = -half + row * spacing;
    for (let col = 0; col < verticesPerSide; col++) {
      const x = -half + col * spacing;
      const index = row * verticesPerSide + col;
      positions[index * 3] = x;
      positions[index * 3 + 1] = queries.heightAt(x, z);
      positions[index * 3 + 2] = z;
      tint.copy(colorForBiome(queries.biomeAt(x, z)));
      colors[index * 3] = tint.r;
      colors[index * 3 + 1] = tint.g;
      colors[index * 3 + 2] = tint.b;
    }
  }

  const indices: number[] = [];
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      const a = row * verticesPerSide + col;
      const b = a + 1;
      const c = a + verticesPerSide;
      const d = c + 1;
      // Two triangles per cell wound counter-clockwise seen from above.
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: GROUND_ROUGHNESS,
    metalness: GROUND_METALNESS,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "terrain-mesh";
  mesh.receiveShadow = true;
  return mesh;
}
