import type { NavEdge, NavGraph, NavNode } from "../../nav/types.js";
import { buildGraph, createBuildingEntryPoint } from "../../nav/builder.js";
import { isDistrictKind } from "../districts/profiles.js";
import { assignBlocksToDistricts } from "../districts/partition.js";
import {
  createFlatTerrain,
  generateTerrain,
  createTerrainQueries,
  type TerrainData,
} from "../terrain/index.js";
import {
  COUNTRYSIDE_DISTRICT_ID,
  countrysideDistrict,
  districtsForSettlement,
  SETTLEMENT_PROFILES,
} from "../settlements/profiles.js";
import {
  placeSettlements,
  validateDefinitions,
  type PlacedRegion,
} from "../settlements/placement.js";
import type { GeneratedSettlement } from "../settlements/types.js";
import { createRng, type Rng } from "./rng.js";
import {
  generateRoadNetwork,
  gridLinePositions,
  type RoadDestination,
} from "./road-network.js";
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
  DistrictDefinition,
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

  // The road-line scaffold comes first: settlements and parcels are placed
  // on these jittered lines, and the road network reports the same values
  // back, so streets can never drift off the block scaffold.
  const roadParams = {
    columns: grid.columns,
    rows: grid.rows,
    blockSize: grid.blockSize,
    jitterMax: grid.jitterMax,
    roadWidth: grid.roadWidth,
  };
  const { linesX: lineX, linesZ: lineZ } = gridLinePositions(seed, roadParams);

  const blockRows = grid.rows - 1;
  const blockCols = grid.columns - 1;

  // A declared settlement list switches generation to regional mode: each
  // settlement plants its own rectangle and its districts come from the tier
  // profile; a definition without settlements keeps the single-list layout
  // byte-for-byte.
  const settlementsDeclared =
    Array.isArray(definition.settlements) && definition.settlements.length > 0;

  const districtList: DistrictDefinition[] = [];
  let districtByBlock: number[];
  /** Row-major per block; null outside settlements mode. */
  let blockSettlementId: (string | undefined)[] | null = null;
  let regions: PlacedRegion[] = [];

  if (!settlementsDeclared) {
    const legacyDistricts = definition.districts ?? [];
    if (legacyDistricts.length > blockRows * blockCols) {
      throw new Error(
        `World definition "${definition.id}" declares more districts than the grid has blocks`
      );
    }
    districtList.push(...legacyDistricts);
    // Districts grow as contiguous regions of neighbouring blocks, so each
    // one reads as a single neighbourhood on the map.
    districtByBlock = assignBlocksToDistricts(
      blockRows,
      blockCols,
      legacyDistricts.length,
      rand
    );
  } else {
    const queries = createTerrainQueries(terrain);
    regions = placeSettlements(seed, definition.settlements!, {
      blockRows,
      blockCols,
      buildableAt: (row, col) =>
        queries.isBuildable(
          (lineX[col] + lineX[col + 1]) / 2,
          (lineZ[row] + lineZ[row + 1]) / 2
        ),
    });
    for (const region of regions) {
      districtList.push(...districtsForSettlement(region.definition));
    }
    districtList.push(countrysideDistrict());

    const districtIndexOf = new Map<string, number>();
    for (let index = 0; index < districtList.length; index++) {
      const id = districtList[index].id;
      if (districtIndexOf.has(id)) {
        throw new Error(
          `World definition "${definition.id}" resolves duplicate district id "${id}" across its settlements`
        );
      }
      districtIndexOf.set(id, index);
    }
    const countrysideIndex = districtIndexOf.get(COUNTRYSIDE_DISTRICT_ID);
    if (countrysideIndex === undefined) {
      throw new Error(
        `World definition "${definition.id}" is missing the countryside district`
      );
    }

    districtByBlock = new Array<number>(blockRows * blockCols).fill(
      countrysideIndex
    );
    blockSettlementId = new Array<string | undefined>(
      blockRows * blockCols
    ).fill(undefined);

    // Each settlement partitions its own rectangle with the same contiguous-
    // growth rule the single-city path uses, drawn in declaration order.
    for (const region of regions) {
      const rows = region.rowEnd - region.rowStart + 1;
      const cols = region.colEnd - region.colStart + 1;
      const localDistricts = districtsForSettlement(region.definition);
      if (localDistricts.length > rows * cols) {
        throw new Error(
          `Settlement "${region.definition.id}" has more districts (${String(
            localDistricts.length
          )}) than its region holds blocks (${String(rows * cols)})`
        );
      }
      const localOwner = assignBlocksToDistricts(
        rows,
        cols,
        localDistricts.length,
        rand
      );
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const index =
            (region.rowStart + r) * blockCols + (region.colStart + c);
          districtByBlock[index] = districtIndexOf.get(
            localDistricts[localOwner[r * cols + c]].id
          )!;
          blockSettlementId[index] = region.definition.id;
        }
      }
    }
  }

  const districtById = new Map<string, DistrictDefinition>();
  for (const district of districtList) districtById.set(district.id, district);

  const blocksById = new Map<string, GeneratedBlock[]>();
  const blocks: GeneratedBlock[] = [];
  for (let r = 0; r < blockRows; r++) {
    for (let c = 0; c < blockCols; c++) {
      const index = r * blockCols + c;
      const district = districtList[districtByBlock[index]];
      const inset = grid.roadWidth / 2 + BLOCK_INSET;
      const settlementId = blockSettlementId?.[index];
      const block: GeneratedBlock = {
        row: r,
        column: c,
        districtId: district.id,
        ...(settlementId !== undefined ? { settlementId } : {}),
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
  for (const district of districtList) {
    const owned = blocksById.get(district.id);
    if (owned === undefined || owned.length === 0) continue;
    districts.push({
      id: district.id,
      kind: district.kind,
      bounds: unionBounds(owned),
    });
  }

  // Roads are destination-driven: settlements — or, in the legacy single-city
  // layout, district centroids — are the anchors the network routes between,
  // interior district centers are collector aims, and owned blocks are the
  // parcels frontage lanes end against. Countryside keeps no roads at all.
  const destinations: RoadDestination[] = settlementsDeclared
    ? regions.map((region) => {
        const owned = blocks.filter(
          (block) => block.settlementId === region.definition.id
        );
        const width = lineX[region.colEnd + 1] - lineX[region.colStart];
        const depth = lineZ[region.rowEnd + 1] - lineZ[region.rowStart];
        const centerX = (lineX[region.colStart] + lineX[region.colEnd + 1]) / 2;
        const centerZ = (lineZ[region.rowStart] + lineZ[region.rowEnd + 1]) / 2;
        const byDistrict = new Map<string, GeneratedBlock[]>();
        for (const block of owned) {
          const list = byDistrict.get(block.districtId);
          if (list === undefined) byDistrict.set(block.districtId, [block]);
          else list.push(block);
        }
        const subCenters: { x: number; z: number }[] = [];
        for (const list of byDistrict.values()) {
          if (subCenters.length >= 4) break;
          let sumX = 0;
          let sumZ = 0;
          for (const block of list) {
            sumX += (block.minX + block.maxX) / 2;
            sumZ += (block.minZ + block.maxZ) / 2;
          }
          const sx = sumX / list.length;
          const sz = sumZ / list.length;
          if (
            Math.hypot(sx - centerX, sz - centerZ) >
            Math.min(width, depth) * 0.18
          ) {
            subCenters.push({ x: sx, z: sz });
          }
        }
        return {
          id: region.definition.id,
          x: centerX,
          z: centerZ,
          radius: Math.max(grid.blockSize * 0.6, Math.min(width, depth) / 2),
          subCenters,
          parcels: owned,
        };
      })
    : districts.map((district) => {
        const bounds = district.bounds;
        return {
          id: district.id,
          x: (bounds.minX + bounds.maxX) / 2,
          z: (bounds.minZ + bounds.maxZ) / 2,
          radius: Math.max(
            grid.blockSize * 0.6,
            Math.min(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2
          ),
          parcels: blocks.filter((block) => block.districtId === district.id),
        };
      });

  const network = generateRoadNetwork(seed, roadParams, terrain, {
    destinations,
  });
  const roadNodes = network.nodes;
  const roadEdges = network.edges;

  const buildings: BuildingPlacement[] = [];
  // City-wide state for collision and institution uniqueness: every accepted
  // footprint box and placement record, compared against for each new slot.
  const placedBoxes: GroundBox[] = [];
  const placedRecords: PlacementRecord[] = [];
  for (const block of blocks) {
    const district = districtById.get(block.districtId);
    if (district === undefined) continue;
    // Countryside stays genuinely empty: the jittered slot count below would
    // otherwise sprinkle stray buildings through the land between settlements.
    if (settlementsDeclared && block.settlementId === undefined) continue;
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

  // Landmark guarantee: tiers whose plan promises landmarks plant them here,
  // after every block is placed, so district pools stay baseline and no shared
  // RNG drift can move another settlement's layout. Deterministic; skipped
  // when nothing fits — never overlapping.
  if (settlementsDeclared) {
    plantMissingLandmarks(
      regions,
      blocks,
      buildings,
      placedBoxes,
      placedRecords,
      rand
    );
    // One station per settlement anchors the rail network (W10). It runs on
    // its own labelled RNG stream, so neither the shared layout stream nor
    // another settlement's station can drift because of it.
    plantStations(seed, regions, blocks, buildings, placedBoxes, placedRecords);
  }

  return {
    seed,
    definitionId: definition.id,
    map,
    roadNodes,
    roadEdges,
    blocks,
    districts,
    ...(settlementsDeclared
      ? {
          settlements: regions.map(
            (region) =>
              ({
                id: region.definition.id,
                type: region.definition.type,
                name: region.definition.name,
                populationTarget: region.definition.populationTarget,
                blockRange: {
                  minRow: region.rowStart,
                  maxRow: region.rowEnd,
                  minCol: region.colStart,
                  maxCol: region.colEnd,
                },
                bounds: unionBounds(
                  blocks.filter(
                    (block) => block.settlementId === region.definition.id
                  )
                ),
                districtIds: districtsForSettlement(region.definition).map(
                  (district) => district.id
                ),
              }) satisfies GeneratedSettlement
          ),
        }
      : {}),
    buildings,
    terrain,
  };
}

/**
 * Plants the landmarks each settlement tier's `landmarkPlan` promises. Runs
 * after every block is placed on purpose: district building pools stay at
 * their baseline kinds, so this pass cannot shift another settlement's RNG
 * stream or layout. Reuses the same candidate-position and overlap rules as
 * the normal placement loop; a kind with no free slot left in its settlement
 * is skipped deterministically rather than overlapped.
 */
function plantMissingLandmarks(
  regions: readonly PlacedRegion[],
  blocks: readonly GeneratedBlock[],
  buildings: BuildingPlacement[],
  placedBoxes: GroundBox[],
  placedRecords: PlacementRecord[],
  rand: Rng
): void {
  for (const region of regions) {
    const plan = SETTLEMENT_PROFILES[region.definition.type].landmarkPlan ?? [];
    if (plan.length === 0) {
      continue;
    }
    const districtIds = new Set(
      districtsForSettlement(region.definition).map((district) => district.id)
    );
    for (const type of plan) {
      const owned = buildings.some(
        (building) =>
          districtIds.has(building.districtId) && building.type === type
      );
      if (owned) {
        continue;
      }
      plantOneLandmark(
        type,
        region,
        blocks,
        buildings,
        placedBoxes,
        placedRecords,
        rand
      );
    }
  }
}

/** Plants one landmark kind in the first free slot it fits; false if none. */
function plantOneLandmark(
  type: string,
  region: PlacedRegion,
  blocks: readonly GeneratedBlock[],
  buildings: BuildingPlacement[],
  placedBoxes: GroundBox[],
  placedRecords: PlacementRecord[],
  rand: Rng
): boolean {
  const slot = findFreeSlot(type, region, blocks, placedBoxes, rand);
  if (slot === null) {
    return false;
  }
  placedBoxes.push(footprintBox(slot.spot, type, slot.orientation));
  placedRecords.push({
    type,
    x: slot.spot.x,
    z: slot.spot.z,
    blockRow: slot.block.row,
    blockColumn: slot.block.column,
  });
  buildings.push({
    id: `landmark-${region.definition.id}-${type}`,
    type,
    position: { x: slot.spot.x, y: 0, z: slot.spot.z },
    orientation: slot.orientation,
    districtId: slot.block.districtId,
  });
  return true;
}

/**
 * Finds the first free footprint slot inside one settlement's blocks, drawing
 * candidate positions from `rand` in block, edge, and attempt order. Returns
 * null when nothing fits — skipping rather than overlapping keeps the
 * invariant both callers share.
 */
function findFreeSlot(
  type: string,
  region: PlacedRegion,
  blocks: readonly GeneratedBlock[],
  placedBoxes: GroundBox[],
  rand: Rng
): {
  block: GeneratedBlock;
  spot: { x: number; z: number };
  orientation: number;
} | null {
  const footprint = buildingFootprint(type);
  for (const block of blocks) {
    if (block.settlementId !== region.definition.id) {
      continue;
    }
    for (let edge = 0; edge < 4; edge++) {
      const orientation = orientationForEdge(edge);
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
        return { block, spot, orientation };
      }
    }
  }
  return null;
}

/**
 * Plants exactly one station per settlement: the anchor the rail subsystem
 * builds its stations and lines over. Runs after landmarks on a dedicated
 * labelled stream; a settlement with no free slot is skipped deterministically
 * rather than overlapped.
 */
function plantStations(
  seed: number,
  regions: readonly PlacedRegion[],
  blocks: readonly GeneratedBlock[],
  buildings: BuildingPlacement[],
  placedBoxes: GroundBox[],
  placedRecords: PlacementRecord[]
): void {
  const rand = createRng(seed, "stations");
  for (const region of regions) {
    const slot = findFreeSlot("station", region, blocks, placedBoxes, rand);
    if (slot === null) {
      continue;
    }
    placedBoxes.push(footprintBox(slot.spot, "station", slot.orientation));
    placedRecords.push({
      type: "station",
      x: slot.spot.x,
      z: slot.spot.z,
      blockRow: slot.block.row,
      blockColumn: slot.block.column,
    });
    buildings.push({
      id: `station-${region.definition.id}`,
      type: "station",
      position: { x: slot.spot.x, y: 0, z: slot.spot.z },
      orientation: slot.orientation,
      districtId: slot.block.districtId,
    });
  }
}

/**
 * Converts a generated city into a validated navigation graph: the road
 * network plus a door node and door edge per building entry and exit, so
 * existing road, furniture, and vegetation consumers can work with
 * generated cities.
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
  if (
    !settlementsDeclared(definition) &&
    !isNonEmptyArray(definition.districts ?? [])
  ) {
    throw new Error(
      `World definition "${definition.id}" requires at least one district or a settlements list`
    );
  }
  if (settlementsDeclared(definition)) {
    validateDefinitions(definition.settlements!);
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
  for (const district of definition.districts ?? []) {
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

/** True when the definition declares a usable multi-settlement list. */
function settlementsDeclared(definition: WorldDefinition): boolean {
  return (
    Array.isArray(definition.settlements) && definition.settlements.length > 0
  );
}

/** Runtime guard for untyped JSON input; does not narrow the caller's type. */
function isNonEmptyArray(value: readonly unknown[]): boolean {
  return Array.isArray(value) && value.length > 0;
}
