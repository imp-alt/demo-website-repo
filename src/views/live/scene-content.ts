import * as THREE from "three";
import { addGeneratedBuildings } from "../../buildings/placement-meshes.js";
import { groundPlacement } from "../../buildings/foundation.js";
import { graphToRoadLayout } from "../../nav/roads.js";
import type { RoadLayout } from "../../world/roads-types.js";
import type { BuildingPlacement } from "../../world/generation/types.js";
import {
  ACCENT_LIGHT,
  ACCENT_SIGN,
  ACCENT_WINDOW,
  ROAD_SURFACE,
  VEGETATION_FOLIAGE,
} from "../../render/palette.js";
import {
  createBusAsset,
  createCargoHaulerAsset,
  createDeliveryTruckAsset,
  createTrainConsistAsset,
  createWasteTruckAsset,
  type VehicleMeshAsset,
} from "../../render/vehicle-meshes.js";
import { CitizenCrowdRenderer } from "../../render/crowd.js";
import {
  buildTerrain,
  type TerrainHandles,
} from "../../render/terrain/index.js";
import type { LiveWorld } from "../../sim/live-world.js";
import type { VehiclePurpose } from "../../sim/vehicles/index.js";
import type { Position } from "../../core/types/index.js";
import { createTerrainQueries } from "../../world/terrain/index.js";
import type { TerrainData } from "../../world/terrain/types.js";
import { buildStreetFurniture } from "../../world/furniture/furniture.js";
import { buildVegetation } from "../../world/vegetation/vegetation.js";
import { buildRoadNetwork } from "../../world/roads.js";

/** Body height of every vehicle and bus asset; meshes rest just above it. */
export const VEHICLE_BODY_HEIGHT = 1.4;
/** Rest above the road surface. */
export const VEHICLE_MESH_Y_OFFSET = VEHICLE_BODY_HEIGHT / 2 + 0.06;
/** Height of the train-car body envelope; taller than every road vehicle. */
export const TRAIN_BODY_HEIGHT = 1.9;
/** Rest above the rail bed for train meshes. */
export const TRAIN_MESH_Y_OFFSET = TRAIN_BODY_HEIGHT / 2 + 0.06;

/**
 * Longest ballast sample spacing along a track chord, in world units: half a
 * terrain cell, so the ribbon's vertex grid straddles at most one bilinear
 * cell and every vertex can rest exactly on the queried surface.
 */
const RAIL_BALLAST_MAX_PIECE_LENGTH = 1;
/** Ballast slab thickness; the top face rests this far above the surface. */
const RAIL_BALLAST_THICKNESS = 0.14;
/** Ballast slab width across the track. */
const RAIL_BALLAST_WIDTH = 2.4;
/** Samples across the ballast width; five columns keep the ribbon tight. */
const RAIL_BALLAST_COLUMNS = 5;

// Furniture and vegetation seeds are fixed constants of the scene, not of
// the world seed: the same city always renders the same streetscape.
const FURNITURE_SEED = 20250214;
const VEGETATION_SEED = 777001;

// Scatter keeps this much clearance around every building footprint and road
// corridor, so trees and rocks never pierce the built city.
const BUILDING_CLEARANCE = 7;
const ROAD_CLEARANCE = 3;

/** Options for {@link buildSceneContent}. */
export interface SceneContentOptions {
  /** Side length of the ground the terrain layer covers; matches the scene extent. */
  readonly groundSide: number;
}

/** Mesh handles the frame loop needs to keep in sync with simulation state. */
export interface SceneContent {
  /** Instanced building group whose mesh names resolve placement ids. */
  readonly buildingsGroup: THREE.Group;
  /** The crowd's single instanced batch of citizens. */
  readonly crowd: CitizenCrowdRenderer;
  /** One mesh per registered shuttle, keyed by vehicle id. */
  readonly vehicleMeshes: ReadonlyMap<string, THREE.Mesh>;
  /** One mesh per registered bus, keyed by bus id. */
  readonly busMeshes: ReadonlyMap<string, THREE.Mesh>;
  /** One mesh per registered train, keyed by train id. */
  readonly trainMeshes: ReadonlyMap<string, THREE.Mesh>;
  /** Handles to the terrain layer; the owning view disposes them on destroy. */
  readonly terrain: TerrainHandles;
  /** Terrain elevation at a world position; datum outside the generated map. */
  readonly heightAt: (x: number, z: number) => number;
}

/**
 * Builds all static and entity scene content for the live world: the terrain
 * landscape, road network, street furniture, vegetation, generated building
 * meshes, vehicle and bus meshes, and the citizen crowd. Everything here is
 * deterministic from the world and the fixed scene seeds, so the same world
 * always renders the same city. Static content rests on the terrain: every
 * rendered mesh is lifted to `heightAt` on render-side copies only — the
 * navigation graph and simulation entities stay at their authoritative data.
 */
export function buildSceneContent(
  scene: THREE.Scene,
  world: LiveWorld,
  options: SceneContentOptions
): SceneContent {
  const { city } = world.scaleWorld;
  const terrainData = city.terrain;
  const queries = createTerrainQueries(terrainData);

  // Road network, street furniture, and vegetation from the generated graph.
  // All three are deterministic from the layout and seeded above, so the
  // same world always renders the same streetscape.
  const roadLayout = graphToRoadLayout(world.scaleWorld.navGraph);
  // The road builder conforms its meshes to the terrain itself, so the road
  // group must not go through the blanket lift below.
  buildRoadNetwork(scene, world.scaleWorld.navGraph, queries.heightAt);
  const furnitureGroup = buildStreetFurniture(
    scene,
    roadLayout,
    FURNITURE_SEED
  );
  const vegetationGroup = buildVegetation(scene, roadLayout, VEGETATION_SEED);

  // Every generated placement becomes its typed building entity mesh; seeds
  // derive from placement ids, so one city always looks the same. Districts
  // travel alongside the placements so variation and environmental props can
  // read each neighbourhood's kind.
  const buildingsGroup = addGeneratedBuildings(
    scene,
    city.buildings,
    city.districts
  );

  // The terrain landscape: continuous biome-colored mesh, river water sheet,
  // and seeded tree/rock scatter kept clear of buildings and roads.
  const terrain = buildTerrain(scene, terrainData, queries, {
    side: options.groundSide,
    seed: world.scaleWorld.seed,
    isBlocked: createScatterBlocker(terrainData, city.buildings, roadLayout),
  });

  // Lift the rendered static content onto the landscape. Each builder adds
  // its group untransformed at the scene root, so a mesh's local coordinates
  // are world coordinates and the lift reads straight off position. The road
  // network is excluded: it bakes terrain conformity into its vertices.
  liftToTerrain(furnitureGroup, queries.heightAt);
  liftToTerrain(vegetationGroup, queries.heightAt);
  // Buildings ground at every footprint sample instead of one anchor point:
  // each group lifts to the lowest terrain height under its footprint, so no
  // corner floats, and a foundation plinth carries visible geometry below
  // grade into the hillside on slopes.
  buildingsGroup.children.forEach((child, index) => {
    const placement = city.buildings[index] as BuildingPlacement;
    const grounding = groundPlacement(placement, queries.heightAt);
    child.position.y = grounding.liftY;
    child.add(grounding.plinth);
  });

  // Each purpose reads as a distinct fleet type: one shared merged geometry
  // and material set per asset, so every vehicle of a type draws from the
  // same geometry upload. The primary body colour stays keyed by purpose.
  const vehicleBodyColors: Record<VehiclePurpose, number> = {
    delivery: ACCENT_SIGN,
    waste: VEGETATION_FOLIAGE,
    transit: ACCENT_WINDOW,
    merchant: ACCENT_LIGHT,
  };
  const vehicleAssets: Record<VehiclePurpose, VehicleMeshAsset> = {
    delivery: createDeliveryTruckAsset(vehicleBodyColors.delivery),
    waste: createWasteTruckAsset(vehicleBodyColors.waste),
    transit: createBusAsset(vehicleBodyColors.transit),
    merchant: createCargoHaulerAsset(vehicleBodyColors.merchant),
  };

  const vehicleMeshes = new Map<string, THREE.Mesh>();

  // Every mesh faces local +Z, the axis the heading helper writes into
  // rotation.y, and rests on terrain through the caller's Y offset.
  for (const id of world.vehicleSystem.listVehicleIds()) {
    const snapshot = world.vehicleSystem.vehicleOf(id);
    if (!snapshot) {
      continue;
    }
    const asset = vehicleAssets[snapshot.purpose];
    const mesh = new THREE.Mesh(asset.geometry, asset.materials);
    mesh.castShadow = true;
    scene.add(mesh);
    vehicleMeshes.set(id, mesh);
  }

  // Public transportation: one mesh per registered bus, sharing the transit
  // fleet's bus geometry. Cities without two transit placements register no
  // route, so this stays empty.
  const busMeshes = new Map<string, THREE.Mesh>();
  const busAsset = vehicleAssets.transit;
  for (const id of world.transitSystem.listBusIds()) {
    const mesh = new THREE.Mesh(busAsset.geometry, busAsset.materials);
    mesh.castShadow = true;
    scene.add(mesh);
    busMeshes.set(id, mesh);
  }

  // Rail network: ballast strips along every line's track polylines, one
  // merged mesh per chord. Each chord is subdivided to at most
  // RAIL_BALLAST_MAX_PIECE_LENGTH and every piece is lifted and pitched onto
  // the terrain at its own endpoints, so no strip end sags into a rise or
  // hovers over a dip between sparse alignment samples.
  const railGroup = new THREE.Group();
  railGroup.name = "rail-network";
  const ballastMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(ROAD_SURFACE).multiplyScalar(0.75).getHex(),
    roughness: 0.95,
    metalness: 0.0,
    // The conforming ribbon is a single surface; render both faces so the
    // strip reads from any camera angle over a bank.
    side: THREE.DoubleSide,
  });
  for (const lineId of world.railSystem.listLineIds()) {
    const line = world.railSystem.lineOf(lineId);
    if (!line?.legPaths) {
      continue;
    }
    for (let legIndex = 0; legIndex < line.legPaths.length; legIndex++) {
      const leg = line.legPaths[legIndex];
      for (let i = 0; i + 1 < leg.length; i++) {
        const chord = buildBallastChord(leg[i], leg[i + 1], queries.heightAt);
        if (chord === null) {
          continue;
        }
        const segment = new THREE.Mesh(chord, ballastMaterial);
        segment.name = `rail-${lineId}-${legIndex}-${i}`;
        segment.receiveShadow = true;
        railGroup.add(segment);
      }
    }
  }
  scene.add(railGroup);

  // One mesh per registered train: a coupled two-car consist wearing the red
  // accent no other fleet uses, merged into a single geometry so the frame
  // loop keeps syncing one position per train from the rail system.
  const trainAsset = createTrainConsistAsset();
  const trainMeshes = new Map<string, THREE.Mesh>();
  for (const id of world.railSystem.listTrainIds()) {
    const mesh = new THREE.Mesh(trainAsset.geometry, trainAsset.materials);
    mesh.castShadow = true;
    scene.add(mesh);
    trainMeshes.set(id, mesh);
  }

  const crowd = new CitizenCrowdRenderer(scene, world.scaleWorld.citizens, {
    elevationAt: queries.heightAt,
  });

  return {
    buildingsGroup,
    crowd,
    vehicleMeshes,
    busMeshes,
    trainMeshes,
    terrain,
    heightAt: queries.heightAt,
  };
}

/**
 * Marks every terrain cell a prop must not occupy: building footprints and
 * the full road corridors (segments, pavements, intersections). Cells are
 * keyed integers over the map grid; positions outside the map block nothing.
 */
function createScatterBlocker(
  data: TerrainData,
  placements: readonly BuildingPlacement[],
  layout: RoadLayout
): (x: number, z: number) => boolean {
  const blocked = new Set<number>();

  const markDisc = (x: number, z: number, radius: number): void => {
    const minCol = Math.floor((x - radius - data.originX) / data.cellSize);
    const maxCol = Math.floor((x + radius - data.originX) / data.cellSize);
    const minRow = Math.floor((z - radius - data.originZ) / data.cellSize);
    const maxRow = Math.floor((z + radius - data.originZ) / data.cellSize);
    for (let row = minRow; row <= maxRow; row++) {
      if (row < 0 || row >= data.rows) continue;
      for (let col = minCol; col <= maxCol; col++) {
        if (col < 0 || col >= data.columns) continue;
        const centerX = data.originX + (col + 0.5) * data.cellSize;
        const centerZ = data.originZ + (row + 0.5) * data.cellSize;
        const dx = centerX - x;
        const dz = centerZ - z;
        if (dx * dx + dz * dz <= radius * radius) {
          blocked.add(row * data.columns + col);
        }
      }
    }
  };

  for (const placement of placements) {
    markDisc(placement.position.x, placement.position.z, BUILDING_CLEARANCE);
  }

  // Sample each corridor finely enough that no cell slips between samples.
  const step = data.cellSize / 2;
  const markCorridor = (
    from: { x: number; z: number },
    to: { x: number; z: number },
    halfWidth: number
  ): void => {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dz);
    const samples = Math.max(1, Math.ceil(length / step));
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      markDisc(from.x + dx * t, from.z + dz * t, halfWidth + ROAD_CLEARANCE);
    }
  };

  for (const segment of layout.segments) {
    markCorridor(segment.fromPosition, segment.toPosition, segment.width / 2);
  }
  for (const pavement of layout.pavements) {
    markCorridor(
      pavement.fromPosition,
      pavement.toPosition,
      pavement.width / 2
    );
  }
  for (const intersection of layout.intersections) {
    markDisc(
      intersection.position.x,
      intersection.position.z,
      intersection.width / 2
    );
  }

  return (x: number, z: number): boolean => {
    const col = Math.floor((x - data.originX) / data.cellSize);
    const row = Math.floor((z - data.originZ) / data.cellSize);
    if (col < 0 || col >= data.columns || row < 0 || row >= data.rows) {
      return false;
    }
    return blocked.has(row * data.columns + col);
  };
}

/**
 * Raises every mesh under `root` onto the terrain: plain meshes shift their
 * position, baked-matrix meshes recompose their matrix, and instanced meshes
 * lift each instance individually. Groups reach here untransformed, so local
 * coordinates are world coordinates throughout.
 */
/**
 * Builds one rail ballast chord as a single ribbon geometry that conforms to
 * the terrain vertex-by-vertex.
 *
 * The chord is gridded into samples spaced at most
 * RAIL_BALLAST_MAX_PIECE_LENGTH (half a terrain cell) along the track and
 * RAIL_BALLAST_COLUMNS across it; every vertex rests at `heightAt` plus the
 * ballast thickness under its own XZ, so the strip hugs the visible surface
 * exactly: no end sags into a rise, no span hovers over a dip, and wide slabs
 * cannot cantilever off a bank the way a rigid box would. Returns null for a
 * degenerate zero-length chord.
 */
function buildBallastChord(
  a: Position,
  b: Position,
  heightAt: (x: number, z: number) => number
): THREE.BufferGeometry | null {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dz);
  if (length === 0) {
    return null;
  }
  // Unit direction along the chord and its horizontal perpendicular, so the
  // cross-track offsets stay level regardless of the chord's heading.
  const ux = dx / length;
  const uz = dz / length;
  const px = -uz;
  const pz = ux;
  const rows = Math.max(1, Math.ceil(length / RAIL_BALLAST_MAX_PIECE_LENGTH));
  const cols = RAIL_BALLAST_COLUMNS;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const cx = a.x + dx * t;
    const cz = a.z + dz * t;
    for (let c = 0; c < cols; c++) {
      const lateral = (c / (cols - 1) - 0.5) * RAIL_BALLAST_WIDTH;
      const x = cx + px * lateral;
      const z = cz + pz * lateral;
      positions.push(x, heightAt(x, z) + RAIL_BALLAST_THICKNESS, z);
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c + 1 < cols; c++) {
      const i0 = r * cols + c;
      const i1 = i0 + 1;
      const i2 = i0 + cols;
      const i3 = i2 + 1;
      indices.push(i0, i2, i1, i1, i2, i3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function liftToTerrain(
  root: THREE.Object3D,
  heightAt: (x: number, z: number) => number
): void {
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  root.traverse((node) => {
    const instanced = node as THREE.InstancedMesh;
    if (instanced.isInstancedMesh) {
      for (let index = 0; index < instanced.count; index++) {
        instanced.getMatrixAt(index, matrix);
        matrix.decompose(position, quaternion, scale);
        position.y += heightAt(position.x, position.z);
        matrix.compose(position, quaternion, scale);
        instanced.setMatrixAt(index, matrix);
      }
      instanced.instanceMatrix.needsUpdate = true;
      instanced.computeBoundingSphere();
      return;
    }
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) {
      return;
    }
    if (mesh.matrixAutoUpdate) {
      mesh.position.y += heightAt(mesh.position.x, mesh.position.z);
      return;
    }
    // Baked-matrix meshes carry their world transform in `matrix`.
    mesh.matrix.decompose(position, quaternion, scale);
    position.y += heightAt(position.x, position.z);
    matrix.compose(position, quaternion, scale);
    mesh.matrix.copy(matrix);
    mesh.matrixWorldNeedsUpdate = true;
  });
}
