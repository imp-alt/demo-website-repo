import type { ResourceId } from "../../core/types/index.js";
import { ELECTRICITY, FOOD, WATER, WASTE } from "../../core/types/index.js";
import type { SettlementMarketState } from "./types.js";

/**
 * The resource types the simulation recognizes. Trade only accepts these
 * ids: a good outside the set is unknown and refused, so stock, demand,
 * production, and price amounts are always typed by a real `ResourceId`.
 */
const KNOWN_RESOURCES: ReadonlySet<string> = new Set<ResourceId>([
  FOOD,
  WATER,
  ELECTRICITY,
  WASTE,
]);

/** The goods in the fixed order every scan iterates them, for determinism. */
export const TRADEABLE_GOODS: readonly ResourceId[] = [
  FOOD,
  WATER,
  ELECTRICITY,
  WASTE,
];

/**
 * Base price per good in integer cents before scarcity responds. A base
 * keeps prices on comparable scales across settlements; registration may
 * override it per good.
 */
export const BASE_PRICE_CENTS: Readonly<Record<ResourceId, number>> = {
  [FOOD]: 100,
  [WATER]: 80,
  [ELECTRICITY]: 120,
  [WASTE]: 10,
};

/**
 * Simulated seconds of demand one stock window covers. Price reacts to how
 * much stock a settlement holds relative to one window of its own demand:
 * a full window is balanced, less than that is scarce, more is a glut.
 */
export const TRADE_DEMAND_WINDOW_SECONDS = 60;

/** Stock below this many units still forms a window when demand is zero. */
export const DEFAULT_DEMAND_WINDOW_UNITS = 20;

/** Price multiplier at empty shelves: scarcity peaks here. */
const PRICE_CEILING_MULTIPLIER = 3;
/** Price multiplier at or beyond a glut: surplus bottoms out here. */
const PRICE_FLOOR_MULTIPLIER = 0.4;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isKnownResource(value: unknown): value is ResourceId {
  return typeof value === "string" && KNOWN_RESOURCES.has(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * One settlement's market for tradable goods: stored stock, per-good demand
 * and production rates, and a deterministic price that responds to both.
 *
 * The module owns the state; the caller drives it. Price falls as a fraction
 * of linear response between ceiling and floor over the stock-to-window
 * coverage ratio, so selling into a settlement raises its stock and lowers
 * its price, while buying out its stock raises scarcity and the price.
 * Prices stay inside the floor/ceiling band however extreme the stock:
 * bad data can never drive a price negative or unbounded.
 *
 * Invalid inputs — an empty id, an unknown resource, a negative or non-finite
 * amount or rate — are refused without changing any state.
 */
export class SettlementMarket {
  private readonly stock = new Map<ResourceId, number>();
  private readonly demandRate = new Map<ResourceId, number>();
  private readonly productionRate = new Map<ResourceId, number>();
  private readonly basePriceCents = new Map<ResourceId, number>();
  /** Fractional production carries per good, created on registration. */
  private readonly productionCarry = new Map<
    ResourceId,
    { readonly unitsPerSecond: number; carry: number }
  >();

  constructor(readonly settlementId: string) {
    if (!isNonEmptyString(settlementId)) {
      throw new RangeError("settlement id must be a non-empty string");
    }
    for (const good of TRADEABLE_GOODS) {
      this.basePriceCents.set(good, BASE_PRICE_CENTS[good]);
    }
  }

  /**
   * Sets the base price per unit of `good` in integer cents. A negative or
   * non-finite price, or an unknown good, is refused without changing any
   * state.
   */
  setBasePrice(good: ResourceId, cents: number): void {
    if (!isKnownResource(good) || !isFiniteNumber(cents) || cents < 0) {
      return;
    }
    this.basePriceCents.set(good, cents);
  }

  /** Stored units of `good`, zero when the market holds none. */
  stockOf(good: ResourceId): number {
    return this.stock.get(good) ?? 0;
  }

  /**
   * Adds `units` of `good` to stock — a sale landing in the settlement.
   * A negative or non-finite amount, or an unknown good, is refused without
   * changing any state.
   */
  addStock(good: ResourceId, units: number): void {
    if (!isKnownResource(good) || !isFiniteNumber(units) || units < 0) {
      return;
    }
    this.stock.set(good, this.stockOf(good) + units);
  }

  /**
   * Removes up to `units` of `good` from stock — a purchase leaving the
   * settlement — and returns how many units were actually removed. Stock
   * never goes negative: an empty shelf removes nothing. A negative or
   * non-finite amount, or an unknown good, is refused without changing any
   * state.
   */
  removeStock(good: ResourceId, units: number): number {
    if (!isKnownResource(good) || !isFiniteNumber(units) || units <= 0) {
      return 0;
    }
    const available = this.stockOf(good);
    const removed = Math.min(available, units);
    if (removed > 0) {
      this.stock.set(good, available - removed);
    }
    return removed;
  }

  /** Replaces the stock of `good` with `units`; used to seed a market. */
  setStock(good: ResourceId, units: number): void {
    if (!isKnownResource(good) || !isFiniteNumber(units) || units < 0) {
      return;
    }
    this.stock.set(good, units);
  }

  /**
   * Sets the demand rate of `good` in units per simulated second. Demand
   * drains stock as time advances; a negative or non-finite rate is refused
   * without changing any state.
   */
  setDemandRate(good: ResourceId, unitsPerSecond: number): void {
    if (
      !isKnownResource(good) ||
      !isFiniteNumber(unitsPerSecond) ||
      unitsPerSecond < 0
    ) {
      return;
    }
    if (unitsPerSecond === 0) {
      this.demandRate.delete(good);
    } else {
      this.demandRate.set(good, unitsPerSecond);
    }
  }

  /** The demand rate of `good` in units per simulated second, zero when untracked. */
  demandRateOf(good: ResourceId): number {
    return this.demandRate.get(good) ?? 0;
  }

  /**
   * Sets the production rate of `good` in units per simulated second.
   * Production feeds stock as time advances; a negative or non-finite rate
   * is refused without changing any state.
   */
  setProductionRate(good: ResourceId, unitsPerSecond: number): void {
    if (
      !isKnownResource(good) ||
      !isFiniteNumber(unitsPerSecond) ||
      unitsPerSecond < 0
    ) {
      return;
    }
    if (unitsPerSecond === 0) {
      this.productionRate.delete(good);
      this.productionCarry.delete(good);
    } else {
      this.productionRate.set(good, unitsPerSecond);
      const carry = this.productionCarry.get(good);
      this.productionCarry.set(good, {
        unitsPerSecond,
        carry: carry?.carry ?? 0,
      });
    }
  }

  /** The production rate of `good` in units per simulated second, zero when untracked. */
  productionRateOf(good: ResourceId): number {
    return this.productionRate.get(good) ?? 0;
  }

  /**
   * The stock window of `good` in units: what one demand window consumes.
   * A market with no demand for the good still forms a default-sized
   * window, so its price stays reactive instead of freezing.
   */
  windowOf(good: ResourceId): number {
    const rate = this.demandRateOf(good);
    return rate > 0
      ? rate * TRADE_DEMAND_WINDOW_SECONDS
      : DEFAULT_DEMAND_WINDOW_UNITS;
  }

  /**
   * The current price of `good` in integer cents. Coverage one window is
   * balanced pricing; empty stock prices at the ceiling multiplier and a
   * glut at the floor, linearly between. Selling raises stock and lowers
   * the price; buying lowers stock and raises it.
   */
  priceOf(good: ResourceId): number {
    if (!isKnownResource(good)) {
      return 0;
    }
    const coverage = this.stockOf(good) / this.windowOf(good);
    const span = PRICE_CEILING_MULTIPLIER - PRICE_FLOOR_MULTIPLIER;
    const multiplier = Math.max(
      PRICE_FLOOR_MULTIPLIER,
      PRICE_CEILING_MULTIPLIER - span * coverage
    );
    return Math.round((this.basePriceCents.get(good) ?? 0) * multiplier);
  }

  /** Steps demand and production by `dtSeconds`: demand drains stock, production fills it. */
  advance(dtSeconds: number): void {
    if (!isFiniteNumber(dtSeconds) || dtSeconds < 0) {
      return;
    }
    for (const good of TRADEABLE_GOODS) {
      const drain = this.demandRateOf(good) * dtSeconds;
      if (drain > 0) {
        this.removeStock(good, drain);
      }
    }
    // Production carries fractionally like ProductionSystem: each whole
    // unit lands exactly once no matter how the time is sliced.
    for (const [good, rate] of this.productionCarry) {
      const carry = rate.carry + rate.unitsPerSecond * dtSeconds;
      const wholeUnits = Math.floor(carry);
      rate.carry = carry - wholeUnits;
      if (wholeUnits > 0) {
        this.addStock(good, wholeUnits);
      }
    }
  }

  /** A read-only snapshot of the whole market. */
  snapshot(): SettlementMarketState {
    const stock: Partial<Record<ResourceId, number>> = {};
    const demandRate: Partial<Record<ResourceId, number>> = {};
    const productionRate: Partial<Record<ResourceId, number>> = {};
    const prices: Partial<Record<ResourceId, number>> = {};
    for (const good of TRADEABLE_GOODS) {
      const held = this.stockOf(good);
      if (held > 0) stock[good] = held;
      const demand = this.demandRateOf(good);
      if (demand > 0) demandRate[good] = demand;
      const produced = this.productionRateOf(good);
      if (produced > 0) productionRate[good] = produced;
      prices[good] = this.priceOf(good);
    }
    return {
      settlementId: this.settlementId,
      stock,
      demandRate,
      productionRate,
      prices,
    };
  }
}
