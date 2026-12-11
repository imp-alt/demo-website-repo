import type { NavEdge, NavGraph, NavNode } from "../../nav/types.js";
import { buildGraph, createBuildingEntryPoint } from "../../nav/builder.js";
import { isDistrictKind } from "../districts/profiles.js";
import { assignBlocksToDistricts } from "../districts/partition.js";
import {
  createFlatTerrain,
  generateTerrain,
  type TerrainData,
} from "../terrain/index.js";
import { createRng, type Rng } from "./rng.js";
import {
  allowsPlacement,
  buildingFootprint,
  candidatePosition,
  footprintsOverlap,
  footprintBox,
  orientationForEdge,
  type GroundBox,
  type PlacementRecord,
} from "./placement.js";
import type {
  BuildingPlacement,
  GeneratedBlock,
  GeneratedCity,
  GeneratedDistrict,
  WorldDefinition,
} from "./types.js";

/**
 * Distance a building door sits from its footprint centre. It mirrors the
 * entry (+Z) / exit (−Z) door convention of `src/sim/buildings.ts`, so doors
 * produced here connect to road nodes exactly like slice-built buildings.
 */
const DOOR_OFFSET = 5;

/** Fallback set-back applied between a road corridor and a block interior. */
const BLOCK_INSET = 2;

/** Bounded attempts to find a free spot before a slot is skipped. Skipping —
 * never overlapping — keeps houses plentiful where space runs out, which is
 * what `assembleCity` requires: it throws when a city has no housing. */
const PLACEMENT_ATTEMPTS = 8;

/** Generates a city layout from a seed and a world definition. Throws on an
 * invalid seed or definition without producing any output. Pure: the same
 * inputs always yield a deep-equal layout. */
export function generateCity(
  seed: number,
  definition: WorldDefinition
): GeneratedCity {
  validateSeed(seed);
  validateDefinition(definition);

  const rand = createRng(seed);
  const { grid, map } = definition;

  // Terrain draws from its own labelled RNG streams, so enabling it never
  // shifts the road/district/building sequence and layouts stay comparable.
  const terrain: TerrainData =
    definition.terrain?.kind === "generated"
      ? generateTerrain(seed, { width: map.width, depth: map.depth })
      : createFlatTerrain({ width: map.width, depth: map.depth });

  const lineX = roadLinePositions(
    grid.columns,
    grid.blockSize,
    grid.jitterMax,
    rand
  );
  const lineZ = roadLinePositions(
    grid.rows,
    grid.blockSize,
    grid.jitterMax,
    rand
  );

  const roadNodes: NavNode[] = [];
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.columns; c++) {
      roadNodes.push({
        id: `road-${r}-${c}`,
        position: { x: lineX[c], y: 0, z: lineZ[r] },
        kind: "road",
      });
    }
  }

  const roadEdges: NavEdge[] = [];
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.columns; c++) {
      if (c + 1 < grid.columns) {
        roadEdges.push({
          id: `road-edge-h-${r}-${c}`,
          from: `road-${r}-${c}`,
          to: `road-${r}-${c + 1}`,
          kind: "road",
        });
      }
      if (r + 1 < grid.rows) {
        roadEdges.push({
          id: `road-edge-v-${r}-${c}`,
          from: `road-${r}-${c}`,
          to: `road-${r + 1}-${c}`,
          kind: "road",
        });
      }
    }
  }

  const blockRows = grid.rows - 1;
  const blockCols = grid.columns - 1;
  if (definition.districts.length > blockRows * blockCols) {
    throw new Error(
      `World definition "${definition.id}" declares more districts than the grid has blocks`
    );
  }

  // Districts grow as contiguous regions of neighbouring blocks, so each
  // one reads as a single neighbourhood on the map.
  const districtByBlock = assignBlocksToDistricts(
    blockRows,
    blockCols,
    definition.districts.length,
    rand
  );
  const blocksById = new Map<string, GeneratedBlock[]>();
  const blocks: GeneratedBlock[] = [];
  for (let r = 0; r < blockRows; r++) {
    for (let c = 0; c < blockCols; c++) {
      const districtIndex = districtByBlock[r * blockCols + c];
      const district = definition.districts[districtIndex];
      const inset = grid.roadWidth / 2 + BLOCK_INSET;
      const block: GeneratedBlock = {
        row: r,
        column: c,
        districtId: district.id,
        minX: lineX[c] + inset,
        maxX: lineX[c + 1] - inset,
        minZ: lineZ[r] + inset,
        maxZ: lineZ[r + 1] - inset,
      };
      blocks.push(block);
      const existing = blocksById.get(district.id);
      if (existing === undefined) {
        blocksById.set(district.id, [block]);
      } else {
        existing.push(block);
      }
    }
  }

  const districts: GeneratedDistrict[] = [];
  for (const district of definition.districts) {
    const owned = blocksById.get(district.id);
    if (owned === undefined || owned.length === 0) continue;
    districts.push({
      id: district.id,
      kind: district.kind,
      bounds: unionBounds(owned),
    });
  }

  const buildings: BuildingPlacement[] = [];
  // City-wide state for collision and institution uniqueness: every accepted
  // footprint box and placement record, compared against for each new slot.
  const placedBoxes: GroundBox[] = [];
  const placedRecords: PlacementRecord[] = [];
  for (const block of blocks) {
    const district = definition.districts.find(
      (candidate) => candidate.id === block.districtId
    );
    if (district === undefined) continue;
    const count = Math.max(0, district.buildingsPerBlock + rand.nextInt(-1, 2));
    for (let slot = 0; slot < count; slot++) {
      const type = rand.pick(district.buildingTypes);
      // One of four block edges, so buildings line the streets instead of
      // scattering through the block interior.
      const edge = rand.nextInt(0, 4);
      const orientation = orientationForEdge(edge);
      const footprint = buildingFootprint(type);
      for (let attempt = 0; attempt < PLACEMENT_ATTEMPTS; attempt++) {
        const spot = candidatePosition(
          block,
          edge,
          footprint,
          orientation,
          rand
        );
        const box = footprintBox(spot, type, orientation);
        if (placedBoxes.some((taken) => footprintsOverlap(box, taken))) {
          continue;
        }
        const record: PlacementRecord = {
          type,
          x: spot.x,
          z: spot.z,
          blockRow: block.row,
          blockColumn: block.column,
        };
        // An institution refused by its uniqueness rule fails identically on
        // every attempt, so stop drawing rather than waste the slot budget.
        if (!allowsPlacement(record, placedRecords)) break;
        placedBoxes.push(box);
        placedRecords.push(record);
        buildings.push({
          id: `building-${block.row}-${block.column}-${slot}`,
          type,
          position: { x: spot.x, y: 0, z: spot.z },
          orientation,
          districtId: block.districtId,
        });
        break;
      }
    }
  }

  return {
    seed,
    definitionId: definition.id,
    map,
    roadNodes,
    roadEdges,
    blocks,
    districts,
    buildings,
    terrain,
  };
}

/**
 * Converts a generated city into a validated navigation graph: the road grid
 * plus a door node and door edge per building entry and exit, so existing
 * road, furniture, and vegetation consumers can work with generated cities.
 * Throws when the layout references unknown nodes.
 */
export function toNavGraph(city: GeneratedCity): NavGraph {
  const nodes: NavNode[] = [...city.roadNodes];
  const edges: NavEdge[] = [...city.roadEdges];

  for (const building of city.buildings) {
    const entry = createBuildingEntryPoint(
      building.id,
      { x: building.position.x, y: 0, z: building.position.z + DOOR_OFFSET },
      `${building.id}-entry`,
      "building-entry",
      nodes,
      `${building.id}-door-entry`
    );
    nodes.push(entry.node);
    edges.push(entry.edge);

    const exit = createBuildingEntryPoint(
      building.id,
      { x: building.position.x, y: 0, z: building.position.z - DOOR_OFFSET },
      `${building.id}-exit`,
      "building-exit",
      nodes,
      `${building.id}-door-exit`
    );
    nodes.push(exit.node);
    edges.push(exit.edge);
  }

  return buildGraph(nodes, edges);
}

/**
 * Road-line coordinates for one axis, centred on the origin and displaced by
 * at most `jitterMax` per line. The draw order is fixed (ascending line
 * index), so the seeded stream stays reproducible.
 */
function roadLinePositions(
  count: number,
  blockSize: number,
  jitterMax: number,
  rand: Rng
): number[] {
  const start = (-(count - 1) * blockSize) / 2;
  const positions: number[] = [];
  for (let i = 0; i < count; i++) {
    positions.push(
      start + i * blockSize + rand.nextFloat(-jitterMax, jitterMax)
    );
  }
  return positions;
}

/** Bounding box covering every block in the list. */
function unionBounds(
  blocks: readonly GeneratedBlock[]
): GeneratedDistrict["bounds"] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const block of blocks) {
    minX = Math.min(minX, block.minX);
    maxX = Math.max(maxX, block.maxX);
    minZ = Math.min(minZ, block.minZ);
    maxZ = Math.max(maxZ, block.maxZ);
  }
  return { minX, maxX, minZ, maxZ };
}

/** Accepts only finite integers: the seed is shared via URLs and save files. */
function validateSeed(seed: number): void {
  if (!Number.isInteger(seed) || !Number.isFinite(seed)) {
    throw new Error(
      `World generation requires an integer seed, got ${String(seed)}`
    );
  }
}

/** Refuses malformed definitions before any generation state exists. */
function validateDefinition(definition: WorldDefinition): void {
  if (typeof definition?.id !== "string" || definition.id.length === 0) {
    throw new Error("World definition requires a non-empty id");
  }
  if (typeof definition.name !== "string") {
    throw new Error(`World definition "${definition.id}" requires a name`);
  }
  const { map, grid } = definition;
  if (!isPositive(map?.width) || !isPositive(map?.depth)) {
    throw new Error(
      `World definition "${definition.id}" requires a positive map extent`
    );
  }
  if (
    !Number.isInteger(grid?.columns) ||
    grid.columns < 1 ||
    !Number.isInteger(grid?.rows) ||
    grid.rows < 1
  ) {
    throw new Error(
      `World definition "${definition.id}" requires integer columns and rows of at least 1`
    );
  }
  if (!isPositive(grid.blockSize)) {
    throw new Error(
      `World definition "${definition.id}" requires a positive blockSize`
    );
  }
  if (grid.roadWidth < 0 || grid.roadWidth >= grid.blockSize) {
    throw new Error(
      `World definition "${definition.id}" requires roadWidth within [0, blockSize)`
    );
  }
  if (
    typeof grid.jitterMax !== "number" ||
    !Number.isFinite(grid.jitterMax) ||
    grid.jitterMax < 0
  ) {
    throw new Error(
      `World definition "${definition.id}" requires a non-negative jitterMax`
    );
  }
  if (grid.jitterMax >= grid.blockSize / 2) {
    throw new Error(
      `World definition "${definition.id}" requires jitterMax below half the blockSize`
    );
  }
  if (!isNonEmptyArray(definition.districts)) {
    throw new Error(
      `World definition "${definition.id}" requires at least one district`
    );
  }
  if (
    definition.terrain !== undefined &&
    definition.terrain.kind !== "flatlands" &&
    definition.terrain.kind !== "generated"
  ) {
    throw new Error(
      `World definition "${definition.id}" declares unknown terrain kind "${String(
        (definition.terrain as { kind?: unknown }).kind
      )}"`
    );
  }
  const seen = new Set<string>();
  for (const district of definition.districts) {
    if (typeof district.id !== "string" || district.id.length === 0) {
      throw new Error(
        `World definition "${definition.id}" has a district without an id`
      );
    }
    if (seen.has(district.id)) {
      throw new Error(
        `World definition "${definition.id}" repeats district id "${district.id}"`
      );
    }
    seen.add(district.id);
    if (!isDistrictKind(district.kind)) {
      throw new Error(
        `World definition "${definition.id}" district "${district.id}" declares unknown kind "${String(
          district.kind
        )}"`
      );
    }
    if (
      district.buildingTypes.length === 0 ||
      district.buildingTypes.some(
        (type) => typeof type !== "string" || type.length === 0
      )
    ) {
      throw new Error(
        `World definition "${definition.id}" district "${district.id}" requires building types`
      );
    }
    if (
      !Number.isInteger(district.buildingsPerBlock) ||
      district.buildingsPerBlock < 0
    ) {
      throw new Error(
        `World definition "${definition.id}" district "${district.id}" requires a non-negative integer buildingsPerBlock`
      );
    }
  }
}

function isPositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Runtime guard for untyped JSON input; does not narrow the caller's type. */
function isNonEmptyArray(value: readonly unknown[]): boolean {
  return Array.isArray(value) && value.length > 0;
}
