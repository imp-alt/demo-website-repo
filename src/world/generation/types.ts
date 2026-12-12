import type { Position } from "../../core/types/index.js";
import type { NavEdge, NavNode } from "../../nav/types.js";
import type { TerrainData } from "../terrain/types.js";
import type { DistrictKind } from "../districts/types.js";
import type {
  GeneratedSettlement,
  SettlementDefinition,
} from "../settlements/types.js";

/**
 * Terrain style a definition asks for. Absent means `flatlands`, so
 * definitions written before terrain existed keep generating the classic
 * flat-grid world unchanged.
 */
export type TerrainDefinition =
  { readonly kind: "flatlands" } | { readonly kind: "generated" };

/**
 * The JSON-driven input to world generation. A definition describes the
 * shape of a city — its extent, its road grid, its districts and what may be
 * built in each — but never positions: those come from the seed at
 * generation time so one definition yields many reproducible cities.
 */
export interface WorldDefinition {
  /** Identifier of this world definition. */
  readonly id: string;
  /** Human-readable name; free text. */
  readonly name: string;
  /** Map extent in world units; the generated grid is centred on the origin. */
  readonly map: {
    readonly width: number;
    readonly depth: number;
  };
  /** Road-grid parameters: how many lines cross the map and how far apart. */
  readonly grid: {
    /** Number of vertical (constant-x) road lines. */
    readonly columns: number;
    /** Number of horizontal (constant-z) road lines. */
    readonly rows: number;
    /** Nominal distance between neighbouring road lines, in world units. */
    readonly blockSize: number;
    /** Width of a road corridor, used to keep buildings off the asphalt. */
    readonly roadWidth: number;
    /** Maximum seeded displacement of a road line, keeping grids organic. */
    readonly jitterMax: number;
  };
  /**
   * Districts that blocks are assigned to, in definition order. A multi-
   * settlement definition leaves this out: its districts come from each
   * settlement's density profile instead.
   */
  readonly districts?: readonly DistrictDefinition[];
  /**
   * Settlements sharing one map. When present and non-empty, generation
   * plants each settlement's region and derives districts per settlement;
   * when absent, the single-district-list layout above is used unchanged.
   */
  readonly settlements?: readonly SettlementDefinition[];
  /** Terrain style; absent or "flatlands" keeps the flat classic world. */
  readonly terrain?: TerrainDefinition;
}

/** One district declared by a world definition. */
export interface DistrictDefinition {
  /** Unique district identifier. */
  readonly id: string;
  /** Neighbourhood kind; selects the district's activity schedule. */
  readonly kind: DistrictKind;
  /** Building kinds that may be placed in this district. */
  readonly buildingTypes: readonly string[];
  /** Base number of buildings generated per block assigned to this district. */
  readonly buildingsPerBlock: number;
}

/** A city block of the generated road grid, owned by one district. */
export interface GeneratedBlock {
  /** Grid row index of the block (0-based). */
  readonly row: number;
  /** Grid column index of the block (0-based). */
  readonly column: number;
  /** The district this block belongs to. */
  readonly districtId: string;
  /**
   * Settlement owning this block; absent on a single-city world or on
   * countryside blocks a multi-settlement world leaves unclaimed.
   */
  readonly settlementId?: string;
  /** Block interior bounds after excluding the surrounding road corridors. */
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** A district as it materialised for one generated city. */
export interface GeneratedDistrict {
  /** The district identifier from the definition. */
  readonly id: string;
  /** The neighbourhood kind copied from the definition. */
  readonly kind: DistrictKind;
  /** Bounding box covering every block assigned to this district. */
  readonly bounds: {
    readonly minX: number;
    readonly maxX: number;
    readonly minZ: number;
    readonly maxZ: number;
  };
}

/** One building placed in the generated city. */
export interface BuildingPlacement {
  /** Unique placement identifier within the generated city. */
  readonly id: string;
  /** Building kind, drawn from the owning district's building types. */
  readonly type: string;
  /** Ground position of the building footprint. */
  readonly position: Position;
  /** Facade direction: Y rotation in radians, one of four quarter turns,
   * chosen from the block edge the building lines against. */
  readonly orientation: number;
  /** The district whose block contains this placement. */
  readonly districtId: string;
}

/**
 * The deterministic result of generating a city from a seed: the road grid,
 * the district partition of the blocks, and every building placement. All
 * geometry lives in these arrays; converting to a navigation graph is a
 * separate, pure step (`toNavGraph`).
 */
export interface GeneratedCity {
  /** The seed this layout was generated from. */
  readonly seed: number;
  /** Identifier of the world definition used. */
  readonly definitionId: string;
  /** Map extent copied from the definition. */
  readonly map: WorldDefinition["map"];
  /** Road nodes of the hierarchical network: base intersections first
   * (row-major), then bridge banks, subdivisions, and sidewalk points. */
  readonly roadNodes: readonly NavNode[];
  /** Typed road edges — highway / arterial / street / dirt / bridge — with
   * parallel sidewalk edges where streets carry them. */
  readonly roadEdges: readonly NavEdge[];
  /** Every generated block with its district assignment. */
  readonly blocks: readonly GeneratedBlock[];
  /** Districts present in this city, in definition order. */
  readonly districts: readonly GeneratedDistrict[];
  /**
   * Settlements materialised on this map, in declaration order; absent on a
   * single-city world generated from a plain district list.
   */
  readonly settlements?: readonly GeneratedSettlement[];
  /** Building placements, ordered by block then by slot within the block. */
  readonly buildings: readonly BuildingPlacement[];
  /**
   * Elevation and biome data covering the map: generated hills, woods,
   * plains, and rivers when the definition enables terrain, otherwise flat
   * zero-elevation plains everywhere. Placements stay at y=0 until render
   * and road cards lift them onto this surface.
   */
  readonly terrain: TerrainData;
}
