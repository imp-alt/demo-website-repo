export {
  MIN_SETTLEMENTS,
  MAX_SETTLEMENTS,
  SETTLEMENT_TYPES,
  isSettlementType,
  type GeneratedSettlement,
  type SettlementDefinition,
  type SettlementType,
} from "./types.js";
export {
  COUNTRYSIDE_DISTRICT_ID,
  SETTLEMENT_PROFILES,
  countrysideDistrict,
  districtIdFor,
  districtsForSettlement,
  type DistrictPlan,
  type RegionShape,
  type SettlementProfile,
} from "./profiles.js";
export {
  placeSettlements,
  validateDefinitions,
  type PlacementContext,
  type PlacedRegion,
} from "./placement.js";
export { buildSettlementLinks, type SettlementLink } from "./links.js";
