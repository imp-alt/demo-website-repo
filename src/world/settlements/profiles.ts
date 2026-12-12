import type { DistrictDefinition } from "../generation/types.js";
import type { DistrictKind } from "../districts/types.js";
import type { SettlementDefinition, SettlementType } from "./types.js";

/** Block-rectangle shape one settlement tier plants on the shared grid. */
export interface RegionShape {
  /** Height of the planted rectangle, in blocks. */
  readonly rows: number;
  /** Width of the planted rectangle, in blocks. */
  readonly cols: number;
}

/** One district a settlement profile contributes, before id resolution. */
export interface DistrictPlan {
  /** Local district key; city keys are canonical ids, others are prefixed. */
  readonly key: string;
  /** Neighbourhood kind; selects the district's activity schedule. */
  readonly kind: DistrictKind;
  /** Building kinds that may be placed in this district. */
  readonly buildingTypes: readonly string[];
  /** Base buildings per block; the knob that makes each tier denser or sparser. */
  readonly buildingsPerBlock: number;
}

/** What a settlement tier looks like: how much land it takes and what fills it. */
export interface SettlementProfile {
  /** The rectangle this tier plants, in blocks. */
  readonly region: RegionShape;
  /** District mix in placement order. */
  readonly districts: readonly DistrictPlan[];
  /**
   * Landmark kinds the generator guarantees this tier hosts, planted after
   * block placement so district pools stay at their baseline kinds and no
   * shared RNG drift can move another settlement's layout. Absent means the
   * tier hosts none (a village stays cottages plus fields).
   */
  readonly landmarkPlan?: readonly string[];
}

/**
 * Density and composition per tier. A city carries the full five-kind mix
 * at the highest per-block counts; a town adds houses, shops, and a school;
 * a village is cottages plus fields. Landmarks give the upper tiers civic
 * character through `landmarkPlan`: the city raises the marquee anchors
 * (monument, ferris wheel, zoo), a town gets a monument. District building
 * pools stay baseline so landmark planting never shifts another settlement's
 * layout. Buildings-per-area rises strictly with the tier, which is what
 * makes the regional hierarchy readable on the map.
 */
export const SETTLEMENT_PROFILES: Readonly<
  Record<SettlementType, SettlementProfile>
> = {
  city: {
    region: { rows: 8, cols: 8 },
    landmarkPlan: ["monument", "ferris-wheel", "zoo"],
    districts: [
      {
        key: "old-town",
        kind: "residential",
        buildingTypes: ["house"],
        buildingsPerBlock: 10,
      },
      {
        key: "market-district",
        kind: "commercial",
        buildingTypes: ["grocery", "office", "restaurant"],
        buildingsPerBlock: 7,
      },
      {
        key: "harbor-works",
        kind: "industrial",
        buildingTypes: ["warehouse", "factory", "waste"],
        buildingsPerBlock: 3,
      },
      {
        key: "green-quarter",
        kind: "park",
        buildingTypes: ["recreation"],
        buildingsPerBlock: 2,
      },
      {
        key: "civic-center",
        kind: "public",
        buildingTypes: ["school", "medical", "municipal", "transit"],
        buildingsPerBlock: 2,
      },
    ],
  },
  town: {
    region: { rows: 2, cols: 4 },
    landmarkPlan: ["monument"],
    districts: [
      {
        key: "homes",
        kind: "residential",
        buildingTypes: ["house"],
        buildingsPerBlock: 3,
      },
      {
        key: "market",
        kind: "commercial",
        buildingTypes: ["grocery", "restaurant"],
        buildingsPerBlock: 1,
      },
      {
        key: "school",
        kind: "public",
        buildingTypes: ["school"],
        buildingsPerBlock: 1,
      },
    ],
  },
  village: {
    region: { rows: 2, cols: 3 },
    districts: [
      {
        key: "cottages",
        kind: "residential",
        buildingTypes: ["house"],
        buildingsPerBlock: 2,
      },
      {
        key: "fields",
        kind: "industrial",
        buildingTypes: ["farm"],
        buildingsPerBlock: 1,
      },
    ],
  },
};

/**
 * Resolves a profile district key onto its globally unique district id. The
 * city keeps the canonical bare ids views and tests already reference; every
 * other tier prefixes with the settlement id so two towns never collide.
 */
export function districtIdFor(
  type: SettlementType,
  settlementId: string,
  key: string
): string {
  return type === "city" ? key : `${settlementId}-${key}`;
}

/** The district definitions one settlement declaration contributes. */
export function districtsForSettlement(
  definition: SettlementDefinition
): DistrictDefinition[] {
  const profile = SETTLEMENT_PROFILES[definition.type];
  return profile.districts.map((plan) => ({
    id: districtIdFor(definition.type, definition.id, plan.key),
    kind: plan.kind,
    buildingTypes: plan.buildingTypes,
    buildingsPerBlock: plan.buildingsPerBlock,
  }));
}

/**
 * The unclaimed remainder of the block grid. Zero buildings per block keeps
 * it empty countryside between settlements while still giving every block a
 * valid district for overlays and cleanliness bookkeeping.
 */
export function countrysideDistrict(): DistrictDefinition {
  return {
    id: "countryside",
    kind: "park",
    buildingTypes: ["recreation"],
    buildingsPerBlock: 0,
  };
}

/** Id of the countryside district; blocks outside every settlement take it. */
export const COUNTRYSIDE_DISTRICT_ID = "countryside";
