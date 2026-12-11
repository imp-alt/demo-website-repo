/** The biome vocabulary a generated world classifies every land or water cell into. */
export const TERRAIN_BIOMES = ["plains", "woods", "hills", "water"] as const;

/** One biome label; plain string data so maps stay serializable and comparable. */
export type Biome = (typeof TERRAIN_BIOMES)[number];

/** Map extent in world units the terrain covers, centred on the origin like the city grid. */
export interface TerrainExtent {
  readonly width: number;
  readonly depth: number;
}

/**
 * Plain deterministic terrain data for one seed: an elevation grid and a
 * biome grid over cells of `cellSize` world units, centred on the origin.
 * Every field is data — no closures — so two generations from the same seed
 * are deep-equal comparable and the map survives JSON round-trips.
 */
export interface TerrainData {
  /** The seed both grids were generated from. */
  readonly seed: number;
  /** Cell count along x. */
  readonly columns: number;
  /** Cell count along z. */
  readonly rows: number;
  /** World-space size of one cell. */
  readonly cellSize: number;
  /** World x of the western map edge; the covered span is `columns * cellSize`. */
  readonly originX: number;
  /** World z of the northern map edge; the covered span is `rows * cellSize`. */
  readonly originZ: number;
  /** Elevation in metres above datum, indexed `[row][column]`, row-major along z. */
  readonly heights: readonly (readonly number[])[];
  /** Biome per cell, indexed `[row][column]`, same order as `heights`. */
  readonly biomes: readonly (readonly Biome[])[];
}

/**
 * Query surface over {@link TerrainData} used by placement rules, rendering,
 * and pathfinding. Queries take world coordinates, not cell indices.
 */
export interface TerrainQueries {
  /**
   * Elevation in metres at a world position, bilinearly interpolated between
   * cell centres. Points outside the generated extent read as 0.
   */
  heightAt(x: number, z: number): number;
  /** Biome at a world position, or undefined outside the generated extent. */
  biomeAt(x: number, z: number): Biome | undefined;
  /** True when a building footprint may sit here: inside the extent and not water. */
  isBuildable(x: number, z: number): boolean;
  /** True when a citizen may walk here: inside the extent and not water. */
  isWalkable(x: number, z: number): boolean;
}
