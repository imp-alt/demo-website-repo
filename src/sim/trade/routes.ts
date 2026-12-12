import type { ResourceId } from "../../core/types/index.js";
import type { SettlementLink } from "../../world/settlements/links.js";
import { TRADEABLE_GOODS, type SettlementMarket } from "./market.js";
import type { TradeRouteCandidate } from "./types.js";

/**
 * Route candidates between linked settlements, gated on profitability.
 *
 * A candidate exists only where one settlement holds a surplus of a good
 * (stock beyond its local buffer — half a demand window) and a linked
 * settlement needs it (stock below one window), so cargo never ships into a
 * glut. The gate itself is
 * an expected margin in integer cents: units sold at the destination price,
 * minus units bought at the origin price, minus the haul cost over the
 * link's road-network distance times the per-unit-distance cost. Only a
 * strictly positive margin becomes a candidate — a loss-making route is
 * never dispatched.
 *
 * Everything iterates in fixed order (link array order, then
 * {@link TRADEABLE_GOODS}), and the result is sorted by margin descending
 * with ties broken by discovery order, so the same markets always yield the
 * same candidate list.
 */

/**
 * Fraction of one demand window kept home as a local buffer; only the stock
 * above it counts as shippable surplus. Keeping a partial buffer is what lets
 * a dispatch push the origin's coverage below balance — scarcity — so the
 * origin price visibly rises as cargo loads out.
 */
export const LOCAL_BUFFER_FRACTION = 0.5;

/** Units above the local buffer that count as shippable surplus. */
export function surplusUnits(
  market: SettlementMarket,
  good: ResourceId
): number {
  return Math.max(
    0,
    market.stockOf(good) - LOCAL_BUFFER_FRACTION * market.windowOf(good)
  );
}

/** Units below one demand window that a settlement still needs. */
export function neededUnits(
  market: SettlementMarket,
  good: ResourceId
): number {
  return Math.max(0, market.windowOf(good) - market.stockOf(good));
}

/** Options shaping which candidates exist and how their margin reads. */
export interface RoutePlannerOptions {
  /** Cargo units one truck carries; bounds every shipment. */
  readonly cargoCapacity: number;
  /** Haul cost in cents per unit per world-unit distance. */
  readonly transportCostPerUnitDistance: number;
}

/**
 * Every profitable origin→destination shipment between the linked
 * settlements, highest expected margin first. An empty link list or fewer
 * than two known markets yields no candidates.
 */
export function findProfitableRoutes(
  markets: ReadonlyMap<string, SettlementMarket>,
  links: readonly SettlementLink[],
  options: RoutePlannerOptions
): TradeRouteCandidate[] {
  const candidates: TradeRouteCandidate[] = [];
  for (const link of links) {
    // One link describes an unordered pair; trade considers both directions.
    for (const [fromId, toId] of [
      [link.fromId, link.toId],
      [link.toId, link.fromId],
    ] as const) {
      const origin = markets.get(fromId);
      const destination = markets.get(toId);
      if (!origin || !destination || origin === destination) continue;
      for (const good of TRADEABLE_GOODS) {
        const shipSurplus = surplusUnits(origin, good);
        const pullNeed = neededUnits(destination, good);
        const units = Math.floor(
          Math.min(shipSurplus, pullNeed, options.cargoCapacity)
        );
        if (units <= 0) continue;
        const originPriceCents = origin.priceOf(good);
        const destinationPriceCents = destination.priceOf(good);
        const grossCents = units * (destinationPriceCents - originPriceCents);
        const haulCents =
          units * link.distance * options.transportCostPerUnitDistance;
        const expectedMarginCents = Math.round(grossCents - haulCents);
        if (expectedMarginCents <= 0) continue;
        candidates.push({
          fromSettlementId: fromId,
          toSettlementId: toId,
          good,
          units,
          originPriceCents,
          destinationPriceCents,
          distance: link.distance,
          expectedMarginCents,
        });
      }
    }
  }
  // Stable sort keeps discovery order among equal margins.
  return candidates.sort(
    (a, b) => b.expectedMarginCents - a.expectedMarginCents
  );
}
