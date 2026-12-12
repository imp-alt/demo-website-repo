import * as THREE from "three";
import {
  ACCENT_LIGHT,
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

/** Metres of slope at which shading reaches its full darkening. */
const SLOPE_FULL_SHADE = 6;
/** Fractional darkening applied at the steepest faces. */
const SLOPE_MAX_DARKEN = 0.38;
/** Elevation in metres where high ground reaches its full lightening. */
const ELEVATION_FULL_LIGHTEN = 40;
/** Fractional lightening applied at the highest ground. */
const ELEVATION_MAX_LIGHTEN = 0.3;

/** Warm pale highlight high ground blends toward with elevation. */
const SUMMIT_COLOR = new THREE.Color(GROUND_GRASS).lerp(
  new THREE.Color(ACCENT_LIGHT),
  ELEVATION_MAX_LIGHTEN
);

/**
 * Modulates one vertex's biome tint by its local relief so slopes read from
 * orbit even under flat ambient light: steep faces darken toward shadowed
 * rock tones and high ground lifts toward the warm summit highlight.
 * Purely a function of the sampled heights, so the same data always tints
 * identically.
 */
function shadeTint(
  tint: THREE.Color,
  height: number,
  slopeX: number,
  slopeZ: number
): void {
  const slope = Math.hypot(slopeX, slopeZ);
  const shade = 1 - Math.min(slope / SLOPE_FULL_SHADE, 1) * SLOPE_MAX_DARKEN;
  const lift =
    Math.min(Math.max(height, 0) / ELEVATION_FULL_LIGHTEN, 1) *
    ELEVATION_MAX_LIGHTEN;
  tint.lerp(SUMMIT_COLOR, lift);
  tint.multiplyScalar(shade);
}

/**
 * Builds one continuous elevation mesh over the full ground extent: a grid
 * of vertices whose heights read straight from {@link TerrainQueries.heightAt},
 * so the surface matches every other elevation consumer exactly and no cell
 * boundary can crack open. Per-vertex colours carry the biome tint modulated
 * by slope and elevation — steep faces darken, high ground lightens — so the
 * relief stays readable from orbit distance; the mesh casts shadows too, so
 * hills drop visible shade into the valleys beside them. Flatland data yields
 * a flat green plane: every slope and elevation factor collapses to zero.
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
  const heights = new Float32Array(verticesPerSide * verticesPerSide);
  const tint = new THREE.Color();

  for (let row = 0; row < verticesPerSide; row++) {
    const z = -half + row * spacing;
    for (let col = 0; col < verticesPerSide; col++) {
      const x = -half + col * spacing;
      const index = row * verticesPerSide + col;
      positions[index * 3] = x;
      const height = queries.heightAt(x, z);
      positions[index * 3 + 1] = height;
      heights[index] = height;
      positions[index * 3 + 2] = z;
    }
  }

  // Slope comes from central differences over the already-sampled grid: edge
  // vertices clamp to their single inward neighbour. Derived purely from the
  // height samples, never from render state or wall-clock time.
  const at = (row: number, col: number): number =>
    heights[row * verticesPerSide + col];
  for (let row = 0; row < verticesPerSide; row++) {
    for (let col = 0; col < verticesPerSide; col++) {
      const index = row * verticesPerSide + col;
      const left = col > 0 ? at(row, col - 1) : at(row, col);
      const right = col < count ? at(row, col + 1) : at(row, col);
      const north = row > 0 ? at(row - 1, col) : at(row, col);
      const south = row < count ? at(row + 1, col) : at(row, col);
      const slopeX =
        (right - left) /
        ((Math.min(col + 1, count) - Math.max(col - 1, 0)) * spacing);
      const slopeZ =
        (south - north) /
        ((Math.min(row + 1, count) - Math.max(row - 1, 0)) * spacing);
      tint.copy(
        colorForBiome(
          queries.biomeAt(positions[index * 3], positions[index * 3 + 2])
        )
      );
      shadeTint(tint, heights[index], slopeX, slopeZ);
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
  // Hills cast through the scene's PCF shadow pipeline so valleys beside a
  // ridge read as shaded; the terrain still receives every other caster's
  // shadow (buildings, scatter-free props are handled by their own meshes).
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
