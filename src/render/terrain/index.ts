import * as THREE from "three";
import type { TerrainData, TerrainQueries } from "../../world/terrain/types.js";
import { buildTerrainMesh } from "./mesh.js";
import { buildWaterSurface } from "./water.js";
import { buildScatter, type ScatterCounts } from "./scatter.js";

/** Options for assembling the whole terrain layer. */
export interface BuildTerrainOptions {
  /** Side length of the square ground the mesh covers, centred on the origin. */
  readonly side: number;
  /** World seed governing the deterministic scatter layout. */
  readonly seed: number;
  /** Occupancy predicate keeping scatter out of buildings and road corridors. */
  readonly isBlocked?: (x: number, z: number) => boolean;
}

/** Handles to everything {@link buildTerrain} added to the scene. */
export interface TerrainHandles {
  /** The group holding mesh, water, and scatter; named "terrain". */
  readonly group: THREE.Group;
  /** Number of water-biome cells covered by the water surface, if any. */
  readonly waterCells: number;
  /** How many trees and rocks the scatter produced per kind. */
  readonly scatter: ScatterCounts;
  /** Releases every geometry and material the terrain allocated. */
  dispose(): void;
}

/**
 * Turns one {@link TerrainData} into the visible landscape: a continuous
 * slope-and-elevation-shaded biome mesh that casts hill shadows over the full
 * ground extent, river ribbons following their carved channels and flat-level
 * lakes merged into one depth-tinted translucent water sheet, and deterministic
 * instanced tree and rock scatter grounded against the relief across woods and
 * hills. Flatland data still produces a flat plains mesh and simply no water
 * or scatter.
 */
export function buildTerrain(
  scene: THREE.Scene,
  data: TerrainData,
  queries: TerrainQueries,
  options: BuildTerrainOptions
): TerrainHandles {
  const group = new THREE.Group();
  group.name = "terrain";

  group.add(buildTerrainMesh(data, queries, { side: options.side }));

  let waterCells = 0;
  const water = buildWaterSurface(data);
  if (water !== null) {
    waterCells = water.cellCount;
    group.add(water.mesh);
  }

  const scatter = buildScatter(data, queries, {
    seed: options.seed,
    isBlocked: options.isBlocked,
  });
  group.add(scatter.group);

  scene.add(group);

  return {
    group,
    waterCells,
    scatter: scatter.counts,
    dispose() {
      group.traverse((node) => {
        if (node instanceof THREE.Mesh || node instanceof THREE.InstancedMesh) {
          node.geometry.dispose();
          const material = node.material;
          if (Array.isArray(material)) {
            for (const entry of material) entry.dispose();
          } else {
            material.dispose();
          }
        }
      });
      scene.remove(group);
    },
  };
}

export { buildTerrainMesh, type TerrainMeshOptions } from "./mesh.js";
export { buildWaterSurface, type WaterSurface } from "./water.js";
export {
  buildScatter,
  type ScatterCounts,
  type ScatterOptions,
} from "./scatter.js";
