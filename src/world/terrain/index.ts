/**
 * Seeded terrain generation for the world: heightmap, biomes, and rivers as
 * deterministic plain data, plus the elevation/passability query surface that
 * placement rules, rendering, and pathfinding consume. `flatlands` worlds
 * keep the classic flat grid via `createFlatTerrain`.
 */
export { CELL_SIZE, createFlatTerrain, generateTerrain } from "./generate.js";
export { createTerrainQueries } from "./queries.js";
export { TERRAIN_BIOMES } from "./types.js";
export type {
  Biome,
  TerrainData,
  TerrainExtent,
  TerrainQueries,
} from "./types.js";
