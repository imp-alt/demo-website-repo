import * as THREE from "three";
import { ACCENT_METALNESS, ACCENT_WINDOW } from "../palette.js";
import type { TerrainData } from "../../world/terrain/types.js";

/** Height of the water sheet above its river-bed cell centre, in metres. */
const WATER_SURFACE_LIFT = 0.25;

/** Opacity of the water sheet: rivers read as water, beds stay faintly visible. */
const WATER_OPACITY = 0.86;

/** Gloss of the water surface: low roughness so the sun leaves a sheen. */
const WATER_ROUGHNESS = 0.15;

/** Metres of water column at which the depth tint reaches its full darkening. */
const DEPTH_FULL_TINT = 4;

/** Brightest the depth-shaded vertex colour gets: shallow water keeps the base hue. */
const SHALLOW_SHADE = 1;

/** Darkest the depth-shaded vertex colour gets: deep water halves the brightness. */
const DEEP_SHADE = 0.5;

/** A classified water body: what it is, how many cells it covers, and its level. */
export interface WaterBody {
  /** Rivers follow their carved channel; lakes sit at one flat surface level. */
  readonly kind: "river" | "lake";
  /** Water-biome cells belonging to this body. */
  readonly cellCount: number;
  /**
   * The single flat surface height of a lake in metres; null for rivers,
   * whose sheets follow the carved bed cell by cell instead.
   */
  readonly level: number | null;
}

/** A water surface handle: the merged mesh plus how many cells it covers. */
export interface WaterSurface {
  /** The single translucent mesh, named "terrain-water". */
  readonly mesh: THREE.Mesh;
  /** Number of water-biome cells the surface was built from. */
  readonly cellCount: number;
}

/** One water cell ready to become a sheet quad. */
interface WaterCell {
  readonly row: number;
  readonly col: number;
  /** Surface height of this cell's quad in metres. */
  readonly surfaceY: number;
  /** Water column over this cell in metres; drives the depth tint. */
  readonly depth: number;
}

/** The full analysis: bodies in discovery order plus a per-cell body label. */
interface WaterAnalysis {
  readonly bodies: readonly WaterBody[];
  /** Grid key (row * columns + col) -> body index; undefined for dry cells. */
  readonly labelOf: ReadonlyMap<number, number>;
}

/** Fixed 4-connectivity neighbour order: floods stay identical across runs. */
const NEIGHBOURS: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

/**
 * Splits every water-biome cell into connected bodies (4-connectivity,
 * scanned row-major so the split never depends on hash order or wall-clock
 * state) and classifies each one: a component reaching two opposite map
 * edges is the through-flowing river and keeps its bed-following surface;
 * any other component is an inland lake and gets one flat water level
 * derived from its own deepest cell, so a lake reads as a distinct surrounded
 * body rather than a widening of the river. Pure data in, pure data out.
 */
export function classifyWaterBodies(data: TerrainData): readonly WaterBody[] {
  const analysis = analyseWater(data);
  return analysis === null ? [] : analysis.bodies;
}

/**
 * Builds one merged water surface over every water-biome cell: river ribbons
 * follow their carved channel cell by cell while lakes sit at one flat
 * surface level, all drawn with a single shared translucent material tinted
 * per vertex by depth so shallow banks read bright and deep channels read
 * dark. Flatland data has no water cells and yields null.
 */
export function buildWaterSurface(data: TerrainData): WaterSurface | null {
  const { originX, originZ, cellSize } = data;

  const analysis = analyseWater(data);
  if (analysis === null) {
    return null;
  }
  const cells = collectWaterCells(data, analysis);

  // Four vertices and two triangles per cell, merged into one geometry: the
  // whole river network and every lake cost a single draw call regardless
  // of their total extent.
  const positions = new Float32Array(cells.length * 4 * 3);
  const colors = new Float32Array(cells.length * 4 * 3);
  const indices = new Uint32Array(cells.length * 6);

  cells.forEach((cell, index) => {
    const x0 = originX + cell.col * cellSize;
    const z0 = originZ + cell.row * cellSize;
    const x1 = x0 + cellSize;
    const z1 = z0 + cellSize;
    const y = cell.surfaceY;

    // Depth tint: deeper water multiplies the base colour darker. Derived
    // purely from the cell data, so the same seed always tints identically.
    const t = Math.min(Math.max(cell.depth, 0) / DEPTH_FULL_TINT, 1);
    const shade = SHALLOW_SHADE + (DEEP_SHADE - SHALLOW_SHADE) * t;

    const base = index * 4;
    const put = (vertex: number, x: number, z: number): void => {
      positions[(base + vertex) * 3] = x;
      positions[(base + vertex) * 3 + 1] = y;
      positions[(base + vertex) * 3 + 2] = z;
      colors[(base + vertex) * 3] = shade;
      colors[(base + vertex) * 3 + 1] = shade;
      colors[(base + vertex) * 3 + 2] = shade;
    };
    // Wound counter-clockwise seen from above, matching the terrain mesh.
    put(0, x0, z1);
    put(1, x1, z1);
    put(2, x0, z0);
    put(3, x1, z0);

    const indexBase = index * 6;
    indices[indexBase] = base;
    indices[indexBase + 1] = base + 2;
    indices[indexBase + 2] = base + 1;
    indices[indexBase + 3] = base + 1;
    indices[indexBase + 4] = base + 2;
    indices[indexBase + 5] = base + 3;
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    color: ACCENT_WINDOW,
    vertexColors: true,
    roughness: WATER_ROUGHNESS,
    metalness: ACCENT_METALNESS,
    transparent: true,
    opacity: WATER_OPACITY,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "terrain-water";
  mesh.receiveShadow = false;
  return { mesh, cellCount: cells.length };
}

/**
 * Runs the component analysis once: flood-fills every water cell in fixed
 * row-major discovery order, records each component's kind, size, and lake
 * level, and labels every water cell with its component. Returns null when
 * the map holds no water, so callers can skip allocation entirely.
 */
function analyseWater(data: TerrainData): WaterAnalysis | null {
  const { rows, columns, biomes, heights } = data;

  let anyWater = false;
  for (let row = 0; row < rows && !anyWater; row++) {
    for (let col = 0; col < columns; col++) {
      if (biomes[row][col] === "water") {
        anyWater = true;
        break;
      }
    }
  }
  if (!anyWater) {
    return null;
  }

  const visited = new Uint8Array(rows * columns);
  const labelOf = new Map<number, number>();
  const bodies: WaterBody[] = [];
  const stack: number[] = [];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const start = row * columns + col;
      if (visited[start] === 1) continue;
      if (biomes[row][col] !== "water") continue;

      // Flood this component with an explicit stack in the fixed neighbour
      // order, tracking edge contact and the deepest bed cell at once.
      let touchesNorth = false;
      let touchesSouth = false;
      let touchesWest = false;
      let touchesEast = false;
      let deepestBed = Number.NEGATIVE_INFINITY;
      let cellCount = 0;

      visited[start] = 1;
      stack.length = 0;
      stack.push(start);
      while (stack.length > 0) {
        const current = stack.pop()!;
        const cr = Math.floor(current / columns);
        const cc = current % columns;
        cellCount++;
        labelOf.set(current, bodies.length);
        if (cr === 0) touchesNorth = true;
        if (cr === rows - 1) touchesSouth = true;
        if (cc === 0) touchesWest = true;
        if (cc === columns - 1) touchesEast = true;
        deepestBed = Math.max(deepestBed, heights[cr][cc]);
        for (const [dr, dc] of NEIGHBOURS) {
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= columns) continue;
          const key = nr * columns + nc;
          if (visited[key] === 1 || biomes[nr][nc] !== "water") continue;
          visited[key] = 1;
          stack.push(key);
        }
      }

      const isRiver =
        (touchesNorth && touchesSouth) || (touchesWest && touchesEast);
      bodies.push(
        isRiver
          ? { kind: "river", cellCount, level: null }
          : {
              kind: "lake",
              cellCount,
              // One flat level per lake, lifted just clear of the deepest
              // cell so every bed stays covered: no dry islands mid-lake.
              level: deepestBed + WATER_SURFACE_LIFT,
            }
      );
    }
  }

  return { bodies, labelOf };
}

/**
 * Places every water cell in row-major order: lakes flatten onto their body
 * level, rivers keep the carved bed under their lift, and each cell's depth
 * reads against the flat lake level or the highest dry bank around the cell
 * so ribbon edges tint shallow and channels tint deep.
 */
function collectWaterCells(
  data: TerrainData,
  analysis: WaterAnalysis
): WaterCell[] {
  const { rows, columns, biomes, heights } = data;
  const cells: WaterCell[] = [];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      if (biomes[row][col] !== "water") continue;
      const bed = heights[row][col];
      const body = analysis.bodies[analysis.labelOf.get(row * columns + col)!];
      const lakeLevel = body.kind === "lake" ? body.level : null;
      if (lakeLevel !== null) {
        cells.push({ row, col, surfaceY: lakeLevel, depth: lakeLevel - bed });
        continue;
      }
      cells.push({
        row,
        col,
        surfaceY: bed + WATER_SURFACE_LIFT,
        depth: bankHeight(data, row, col) - bed,
      });
    }
  }
  return cells;
}

/** Highest non-water neighbour elevation around one cell; datum when walled in. */
function bankHeight(data: TerrainData, row: number, col: number): number {
  const { rows, columns, biomes, heights } = data;
  let bank = 0;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = row + dr;
      const nc = col + dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= columns) continue;
      if (biomes[nr][nc] === "water") continue;
      bank = Math.max(bank, heights[nr][nc]);
    }
  }
  return bank;
}
