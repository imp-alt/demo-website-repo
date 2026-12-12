import type { Position, ResourceId } from "../../core/types/index.js";
import type { SettlementLink } from "../../world/settlements/links.js";
import type { EconomicEventRecorder } from "../events/economic/index.js";
import type { VehicleSystem } from "../vehicles/index.js";

/**
 * Shared trade types: per-settlement market state, candidate routes with
 * their expected margin, completed-trade records, and merchant-run state.
 * Everything here is a read-only snapshot shape or a construction option;
 * the behaviour lives in `market.ts`, `routes.ts`, and `trade.ts`.
 */

/** One settlement's market as a read-only snapshot. */
export interface SettlementMarketState {
  /** The settlement this market belongs to. */
  readonly settlementId: string;
  /** Stored units per good; goods with no stock are absent. */
  readonly stock: Readonly<Partial<Record<ResourceId, number>>>;
  /** Demand rate per good in units per simulated second; goods without demand are absent. */
  readonly demandRate: Readonly<Partial<Record<ResourceId, number>>>;
  /** Production rate per good in units per simulated second; goods without production are absent. */
  readonly productionRate: Readonly<Partial<Record<ResourceId, number>>>;
  /** Current price per good in integer cents. */
  readonly prices: Readonly<Partial<Record<ResourceId, number>>>;
}

/**
 * A candidate inter-settlement route: which settlement ships which good,
 * how much, and what margin the shipment expects at current prices minus
 * its transport cost over the road-network link distance.
 */
export interface TradeRouteCandidate {
  /** Origin settlement holding the surplus. */
  readonly fromSettlementId: string;
  /** Destination settlement whose demand exceeds supply. */
  readonly toSettlementId: string;
  /** The good the shipment carries. */
  readonly good: ResourceId;
  /** Units the merchant loads at the origin, bounded by capacity and need. */
  readonly units: number;
  /** Origin price at planning time, in integer cents per unit. */
  readonly originPriceCents: number;
  /** Destination price at planning time, in integer cents per unit. */
  readonly destinationPriceCents: number;
  /** Road-network link distance between the settlements, in world units. */
  readonly distance: number;
  /** Expected margin in integer cents: revenue minus purchase and haul cost. */
  readonly expectedMarginCents: number;
}

/** One completed sale as a recorded, inspectable trade. */
export interface TradeRecord {
  /** Settlement the cargo was bought from. */
  readonly fromSettlementId: string;
  /** Settlement the cargo was sold to. */
  readonly toSettlementId: string;
  /** The good that changed hands. */
  readonly good: ResourceId;
  /** Units sold at the destination. */
  readonly units: number;
  /** Sale price per unit at the moment of the sale, in integer cents. */
  readonly unitPriceCents: number;
  /** Total cents the sale moved: `units × unitPriceCents`, rounded. */
  readonly totalCents: number;
  /** Margin the dispatch expected when the merchant left the origin. */
  readonly expectedMarginCents: number;
}

/** Where a merchant run stands in its round trip. */
export type MerchantPhase =
  /** Loaded at the origin and driving toward the destination. */
  | "outbound"
  /** Sold at the destination and driving back to the origin. */
  | "returning"
  /** At rest at its origin, available for the next dispatch. */
  | "idle";

/** One merchant run as a read-only snapshot. */
export interface MerchantRunSnapshot {
  /** The merchant's identifier. */
  readonly merchantId: string;
  /** The road-network vehicle id this merchant drives. */
  readonly vehicleId: string;
  /** Settlement the merchant buys its cargo at. */
  readonly originSettlementId: string;
  /** Settlement the merchant sells its cargo at. */
  readonly destinationSettlementId: string;
  /** The good the merchant carries. */
  readonly good: ResourceId;
  /** Units loaded aboard (zero while idle). */
  readonly units: number;
  /** The current leg of the round trip. */
  readonly phase: MerchantPhase;
  /** Expected margin the dispatch gate computed, in integer cents. */
  readonly expectedMarginCents: number;
}

/** A settlement's trade registration: where its trucks anchor and who lives there. */
export interface SettlementRegistration {
  /** World-space anchor the settlement's trucks route to and from. */
  readonly position: Position;
  /** Residents steering seeded demand; positive number, default zero. */
  readonly populationTarget?: number;
}

/** Construction options for the {@link TradeSystem}. */
export interface TradeSystemOptions {
  /** The road-network vehicle system merchant trucks drive on. */
  readonly vehicleSystem: VehicleSystem;
  /** Inter-settlement links giving each pair's road distance; empty skips routing. */
  readonly links?: readonly SettlementLink[];
  /** Largest number of merchants the fleet may hold; default 2. */
  readonly maxMerchants?: number;
  /** Merchant truck speed in world units per simulated second; default 30. */
  readonly truckSpeed?: number;
  /** Cargo units one truck carries; default 40. */
  readonly cargoCapacity?: number;
  /** Haul cost in cents per unit per world-unit distance; default 0.05. */
  readonly transportCostPerUnitDistance?: number;
  /** M3.16 event log completed trade sales are mirrored into; optional. */
  readonly recorder?: EconomicEventRecorder;
}
