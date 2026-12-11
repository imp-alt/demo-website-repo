import type { Biome, TerrainData, TerrainQueries } from "./types.js";

/**
 * Binds the query API over plain {@link TerrainData}: elevation reads
 * bilinearly between cell centres, biome and passability read the nearest
 * cell. Points outside the generated extent read as datum elevation, no
 * biome, and are neither buildable nor walkable — consumers may treat the
 * world as bounded without special-casing edges.
 */
export function createTerrainQueries(data: TerrainData): TerrainQueries {
  const maxX = data.originX + data.columns * data.cellSize;
  const maxZ = data.originZ + data.rows * data.cellSize;

  return {
    heightAt(x: number, z: number): number {
      if (!inExtent(x, z)) return 0;
      // Sample position in cell-centre coordinates: cell centres sit at
      // (column + 0.5) * cellSize from the origin.
      const fx = (x - data.originX) / data.cellSize - 0.5;
      const fz = (z - data.originZ) / data.cellSize - 0.5;
      const col0 = Math.max(0, Math.min(data.columns - 1, Math.floor(fx)));
      const row0 = Math.max(0, Math.min(data.rows - 1, Math.floor(fz)));
      const col1 = Math.min(data.columns - 1, col0 + 1);
      const row1 = Math.min(data.rows - 1, row0 + 1);
      const tx = clamp01(fx - col0);
      const tz = clamp01(fz - row0);
      const h00 = data.heights[row0][col0];
      const h10 = data.heights[row0][col1];
      const h01 = data.heights[row1][col0];
      const h11 = data.heights[row1][col1];
      const top = h00 + (h10 - h00) * tx;
      const bottom = h01 + (h11 - h01) * tx;
      return top + (bottom - top) * tz;
    },
    biomeAt(x: number, z: number): Biome | undefined {
      const cell = cellAt(x, z);
      return cell === undefined ? undefined : cell.biome;
    },
    isBuildable(x: number, z: number): boolean {
      const cell = cellAt(x, z);
      return cell !== undefined && cell.biome !== "water";
    },
    isWalkable(x: number, z: number): boolean {
      const cell = cellAt(x, z);
      return cell !== undefined && cell.biome !== "water";
    },
  };

  function inExtent(x: number, z: number): boolean {
    return x >= data.originX && x <= maxX && z >= data.originZ && z <= maxZ;
  }

  /** Nearest-cell lookup, or undefined outside the extent. */
  function cellAt(
    x: number,
    z: number
  ): { biome: Biome; height: number } | undefined {
    if (!inExtent(x, z)) return undefined;
    const col = Math.min(
      data.columns - 1,
      Math.max(0, Math.floor((x - data.originX) / data.cellSize))
    );
    const row = Math.min(
      data.rows - 1,
      Math.max(0, Math.floor((z - data.originZ) / data.cellSize))
    );
    return { biome: data.biomes[row][col], height: data.heights[row][col] };
  }
}

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}
