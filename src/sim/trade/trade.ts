import type { Position, ResourceId } from "../../core/types/index.js";
import type { SettlementLink } from "../../world/settlements/links.js";
import { EconomicEventRecorder } from "../events/economic/index.js";
import type { VehicleSystem } from "../vehicles/index.js";
import { SettlementMarket } from "./market.js";
import { findProfitableRoutes, surplusUnits } from "./routes.js";
import type {
  MerchantPhase,
  MerchantRunSnapshot,
  SettlementMarketState,
  SettlementRegistration,
  TradeRecord,
  TradeRouteCandidate,
  TradeSystemOptions,
} from "./types.js";

/**
 * Default bound on the recorded trade log: 200 records. Like the economic
 * event log, the cap keeps memory bounded no matter how long the region
 * trades; the oldest records are evicted as new ones arrive.
 */
export const DEFAULT_MAX_TRADE_RECORDS = 200;

/** Merchant trucks default to the same speed as other road shuttles. */
const DEFAULT_TRUCK_SPEED = 30;
/** One truck defaults to carrying forty units of cargo. */
const DEFAULT_CARGO_CAPACITY = 40;
/** Hauling one unit one world-unit costs five hundredths of a cent. */
const DEFAULT_TRANSPORT_COST_PER_UNIT_DISTANCE = 0.05;
/** The fleet defaults to two merchants: enough for a three-settlement region. */
const DEFAULT_MAX_MERCHANTS = 2;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPosition(value: unknown): value is Position {
  return (
    typeof value === "object" &&
    value !== null &&
    isFiniteNumber((value as Position).x) &&
    isFiniteNumber((value as Position).y) &&
    isFiniteNumber((value as Position).z)
  );
}

interface SettlementEntry {
  readonly market: SettlementMarket;
  readonly anchor: Position;
  readonly populationTarget: number;
}

interface Merchant {
  readonly merchantId: string;
  readonly vehicleId: string;
  /** Empty while the merchant rests idle at its home settlement. */
  originSettlementId: string;
  destinationSettlementId: string;
  good: ResourceId;
  units: number;
  phase: MerchantPhase;
  expectedMarginCents: number;
  /** The route this run occupies, so no second merchant duplicates it; null while idle. */
  routeKey: string | null;
}

/**
 * Inter-settlement trade: per-settlement markets whose prices respond to
 * supply and demand, profit-gated route candidates over the settlement
 * links, and a bounded fleet of merchant trucks driving real round trips on
 * the road network through the shared {@link VehicleSystem}.
 *
 * The module owns the state; the caller drives it. Settlements register
 * with an anchor position, their demand and production rates feed their
 * markets each advance, and seeded stock gives every market a starting
 * position. When a linked pair shows a surplus at one end and a need at the
 * other whose expected margin — units sold at the destination price minus
 * units bought at the origin price minus haul cost over the link distance —
 * is strictly positive, an idle merchant loads the surplus (its scarcity
 * raising the origin price), drives to the destination, sells there (the
 * added stock lowering the destination price), and returns home. No
 * merchant ever runs a loss-making route: candidates exist only where the
 * gate passes, recomputed at current prices on every advance.
 *
 * Completed sales are recorded as inspectable {@link TradeRecord}s in a
 * bounded newest-first log, and mirrored into the injected M3.16
 * {@link EconomicEventRecorder} when one is supplied. Iteration follows
 * insertion order everywhere — settlements, merchants, goods — so identical
 * inputs always produce identical states.
 *
 * Movement belongs to the vehicle system: the caller advances it beside
 * `advance(dtSeconds)`, which settles arrivals and dispatches without moving
 * anything itself. Invalid inputs — an empty id, a malformed position, a
 * negative or non-finite duration, amount, rate, speed, capacity, or cost —
 * are refused without changing any state.
 *
 * Loading is modelled as a market transaction at dispatch: the merchant buys
 * the surplus out of the origin market immediately (which raises its price),
 * and the truck then hauls those units to the destination, where the sale
 * settles on arrival and adds supply (lowering its price).
 */
export class TradeSystem {
  private readonly vehicleSystem: VehicleSystem;
  private readonly links: readonly SettlementLink[];
  private readonly maxMerchants: number;
  private readonly truckSpeed: number;
  private readonly cargoCapacity: number;
  private readonly transportCostPerUnitDistance: number;
  private readonly recorder: EconomicEventRecorder | null;
  private readonly settlements = new Map<string, SettlementEntry>();
  private readonly merchants = new Map<string, Merchant>();
  private readonly trades: TradeRecord[] = [];
  private completedRuns = 0;

  constructor(options: TradeSystemOptions) {
    if (!options || !options.vehicleSystem) {
      throw new RangeError("TradeSystem requires a vehicle system");
    }
    this.vehicleSystem = options.vehicleSystem;
    this.links = Array.isArray(options.links) ? [...options.links] : [];
    this.maxMerchants =
      isFiniteNumber(options.maxMerchants) && options.maxMerchants >= 1
        ? Math.floor(options.maxMerchants)
        : DEFAULT_MAX_MERCHANTS;
    this.truckSpeed =
      isFiniteNumber(options.truckSpeed) && options.truckSpeed > 0
        ? options.truckSpeed
        : DEFAULT_TRUCK_SPEED;
    this.cargoCapacity =
      isFiniteNumber(options.cargoCapacity) && options.cargoCapacity > 0
        ? options.cargoCapacity
        : DEFAULT_CARGO_CAPACITY;
    this.transportCostPerUnitDistance =
      isFiniteNumber(options.transportCostPerUnitDistance) &&
      options.transportCostPerUnitDistance >= 0
        ? options.transportCostPerUnitDistance
        : DEFAULT_TRANSPORT_COST_PER_UNIT_DISTANCE;
    this.recorder = options.recorder ?? null;
  }

  /**
   * Registers `settlementId` with the anchor its trucks route to and from
   * and the residents steering seeded demand. An empty id or a malformed
   * position is refused without changing any state; re-registering replaces
   * the settlement's entry.
   */
  registerSettlement(
    settlementId: string,
    registration: SettlementRegistration
  ): void {
    if (
      typeof settlementId !== "string" ||
      settlementId.length === 0 ||
      !registration ||
      !isPosition(registration.position)
    ) {
      return;
    }
    const populationTarget =
      isFiniteNumber(registration.populationTarget) &&
      registration.populationTarget >= 0
        ? registration.populationTarget
        : 0;
    this.settlements.set(settlementId, {
      market: new SettlementMarket(settlementId),
      anchor: { ...registration.position },
      populationTarget,
    });
  }

  /**
   * Sets the demand rate of `good` at `settlementId` in units per simulated
   * second. Unknown settlements, unknown goods, and negative or non-finite
   * rates are refused without changing any state.
   */
  setDemandRate(
    settlementId: string,
    good: ResourceId,
    unitsPerSecond: number
  ): void {
    this.settlements
      .get(settlementId)
      ?.market.setDemandRate(good, unitsPerSecond);
  }

  /**
   * Sets the production rate of `good` at `settlementId` in units per
   * simulated second. Unknown settlements, unknown goods, and negative or
   * non-finite rates are refused without changing any state.
   */
  setProductionRate(
    settlementId: string,
    good: ResourceId,
    unitsPerSecond: number
  ): void {
    this.settlements
      .get(settlementId)
      ?.market.setProductionRate(good, unitsPerSecond);
  }

  /**
   * Seeds `settlementId`'s stock of `good` with `units`, replacing any
   * previous amount. Unknown settlements, unknown goods, and negative or
   * non-finite amounts are refused without changing any state.
   */
  seedStock(settlementId: string, good: ResourceId, units: number): void {
    this.settlements.get(settlementId)?.market.setStock(good, units);
  }

  /**
   * Pre-registers up to `maxMerchants` merchant vehicles on the vehicle
   * system, parked at alternating settlement anchors. The live view builds
   * one mesh per registered vehicle at assembly time, so calling this before
   * views mount is what makes merchants visible. Safe to call repeatedly;
   * ids stay stable across calls. No-op with fewer than two settlements.
   */
  registerFleet(): void {
    const anchors = [...this.settlements.values()].map((entry) => entry.anchor);
    if (anchors.length < 2) {
      return;
    }
    for (let i = 0; i < this.maxMerchants; i++) {
      const merchantId = `merchant-${String(i)}`;
      const vehicleId = `merchant-truck-${String(i)}`;
      if (!this.merchants.has(merchantId)) {
        this.createMerchant(i);
      }
      this.vehicleSystem.registerVehicle(vehicleId, "merchant", {
        start: anchors[i % anchors.length],
        destination: anchors[(i + 1) % anchors.length],
        speed: this.truckSpeed,
      });
    }
  }

  /**
   * Advances the region by `dtSeconds` of simulated time: demand drains
   * every market and production fills it, arriving merchants sell and turn
   * for home, and profitable candidates dispatch idle merchants. A negative
   * or non-finite duration is refused without changing any state; a zero
   * duration still settles arrivals and dispatches.
   */
  advance(dtSeconds: number): void {
    if (!isFiniteNumber(dtSeconds) || dtSeconds < 0) {
      return;
    }
    for (const entry of this.settlements.values()) {
      entry.market.advance(dtSeconds);
    }
    this.settleArrivals();
    this.dispatchCandidates();
  }

  /** A read-only snapshot of `settlementId`'s market, or null when unregistered. */
  marketOf(settlementId: string): SettlementMarketState | null {
    const entry = this.settlements.get(settlementId);
    return entry ? entry.market.snapshot() : null;
  }

  /** The IDs of every registered settlement, in first-seen order. */
  listSettlementIds(): readonly string[] {
    return [...this.settlements.keys()];
  }

  /** A read-only snapshot of `merchantId`'s run, or null when unknown. */
  merchantOf(merchantId: string): MerchantRunSnapshot | null {
    const merchant = this.merchants.get(merchantId);
    if (!merchant) {
      return null;
    }
    return {
      merchantId: merchant.merchantId,
      vehicleId: merchant.vehicleId,
      originSettlementId: merchant.originSettlementId,
      destinationSettlementId: merchant.destinationSettlementId,
      good: merchant.good,
      units: merchant.units,
      phase: merchant.phase,
      expectedMarginCents: merchant.expectedMarginCents,
    };
  }

  /** The IDs of every merchant in the fleet, in first-seen order. */
  listMerchantIds(): readonly string[] {
    return [...this.merchants.keys()];
  }

  /**
   * The units of `good` at `settlementId` that count as shippable surplus —
   * stock above the local buffer — or null when the settlement is not
   * registered. Zero reads as "nothing to ship", never as an error.
   */
  surplusOf(settlementId: string, good: ResourceId): number | null {
    const entry = this.settlements.get(settlementId);
    return entry ? surplusUnits(entry.market, good) : null;
  }

  /**
   * The currently profitable route candidates no dispatched merchant
   * already occupies, highest expected margin first. Every candidate passes
   * the profitability gate by construction: a candidate existing is the
   * evidence a dispatch would be profitable.
   */
  routeCandidates(): readonly TradeRouteCandidate[] {
    const busy = this.busyRouteKeys();
    return findProfitableRoutes(this.marketsById(), this.links, {
      cargoCapacity: this.cargoCapacity,
      transportCostPerUnitDistance: this.transportCostPerUnitDistance,
    }).filter((candidate) => !busy.has(routeKey(candidate)));
  }

  /**
   * The most recent completed trades, newest first, at most `limit` of them
   * (the whole log when `limit` is omitted or larger).
   */
  recentTrades(limit?: number): readonly TradeRecord[] {
    const result = [...this.trades].reverse();
    return limit === undefined ? result : result.slice(0, Math.max(0, limit));
  }

  /** How many trades the log currently holds (never more than the cap). */
  tradeCount(): number {
    return this.trades.length;
  }

  /**
   * How many merchant runs have finished the full cycle — loaded at the
   * origin, sold at the destination, and back home. A bounded counter of
   * completed round trips, independent of the evicting trade log.
   */
  completedRunCount(): number {
    return this.completedRuns;
  }

  /** Markets keyed by settlement id, for the route planner. */
  private marketsById(): Map<string, SettlementMarket> {
    const markets = new Map<string, SettlementMarket>();
    for (const [settlementId, entry] of this.settlements) {
      markets.set(settlementId, entry.market);
    }
    return markets;
  }

  /** The route keys occupied by dispatched merchants, in fleet order. */
  private busyRouteKeys(): Set<string> {
    const busy = new Set<string>();
    for (const merchant of this.merchants.values()) {
      if (merchant.routeKey !== null) {
        busy.add(merchant.routeKey);
      }
    }
    return busy;
  }

  /** The first resting merchant, or null when every slot is on the road. */
  private idleMerchant(): Merchant | null {
    for (const merchant of this.merchants.values()) {
      if (merchant.phase === "idle") {
        return merchant;
      }
    }
    return null;
  }

  /** Adds one idle merchant slot, numbered after the existing ones. */
  private createMerchant(index: number): Merchant {
    const merchant: Merchant = {
      merchantId: `merchant-${String(index)}`,
      vehicleId: `merchant-truck-${String(index)}`,
      originSettlementId: "",
      destinationSettlementId: "",
      good: "food",
      units: 0,
      phase: "idle",
      expectedMarginCents: 0,
      routeKey: null,
    };
    this.merchants.set(merchant.merchantId, merchant);
    return merchant;
  }

  /**
   * Applies arrival actions to every dispatched merchant: an outbound
   * merchant that arrived sells its cargo — recording the sale at the pre-
   * sale price, then letting the added stock lower the destination price —
   * and turns for home; a returning merchant that arrived rests at its
   * origin, releasing its route key and cargo count for the next dispatch.
   */
  private settleArrivals(): void {
    for (const merchant of this.merchants.values()) {
      if (merchant.phase === "idle") {
        continue;
      }
      const snapshot = this.vehicleSystem.vehicleOf(merchant.vehicleId);
      if (!snapshot || snapshot.state !== "arrived") {
        continue;
      }
      if (merchant.phase === "outbound") {
        const destination = this.settlements.get(
          merchant.destinationSettlementId
        );
        if (destination && merchant.units > 0) {
          const unitPriceCents = destination.market.priceOf(merchant.good);
          destination.market.addStock(merchant.good, merchant.units);
          this.recordTrade({
            fromSettlementId: merchant.originSettlementId,
            toSettlementId: merchant.destinationSettlementId,
            good: merchant.good,
            units: merchant.units,
            unitPriceCents,
            totalCents: Math.round(merchant.units * unitPriceCents),
            expectedMarginCents: merchant.expectedMarginCents,
          });
        }
        const originAnchor = this.settlements.get(
          merchant.originSettlementId
        )?.anchor;
        if (originAnchor) {
          this.vehicleSystem.setDestination(merchant.vehicleId, originAnchor);
        }
        merchant.phase = "returning";
        merchant.units = 0;
        continue;
      }
      // Returning: rest at the origin, free the run for the next dispatch.
      merchant.phase = "idle";
      merchant.originSettlementId = "";
      merchant.destinationSettlementId = "";
      merchant.good = "food";
      merchant.units = 0;
      merchant.expectedMarginCents = 0;
      merchant.routeKey = null;
      this.completedRuns += 1;
    }
  }

  /**
   * Dispatches idle merchants onto the best candidates: load the surplus at
   * the origin (its scarcity raising its price), task the truck toward the
   * destination, and occupy the route key so no second merchant duplicates
   * the shipment. A candidate whose truck has no road path refunds its
   * cargo instead of stranding it.
   */
  private dispatchCandidates(): void {
    const candidates = findProfitableRoutes(this.marketsById(), this.links, {
      cargoCapacity: this.cargoCapacity,
      transportCostPerUnitDistance: this.transportCostPerUnitDistance,
    });
    const busy = this.busyRouteKeys();
    for (const candidate of candidates) {
      const key = routeKey(candidate);
      if (busy.has(key)) {
        continue;
      }
      let merchant = this.idleMerchant();
      if (merchant === null && this.merchants.size < this.maxMerchants) {
        // The fleet grows on demand up to its bound; registerFleet only
        // pre-creates slots (and their render meshes) ahead of time.
        merchant = this.createMerchant(this.merchants.size);
      }
      if (merchant === null) {
        break;
      }
      const origin = this.settlements.get(candidate.fromSettlementId);
      const destination = this.settlements.get(candidate.toSettlementId);
      if (!origin || !destination) {
        continue;
      }
      const loaded = origin.market.removeStock(candidate.good, candidate.units);
      if (loaded <= 0) {
        continue;
      }
      // Rigs that never called registerFleet still get their truck on first
      // dispatch: the merchant run cannot move without a registered vehicle.
      if (!this.vehicleSystem.vehicleOf(merchant.vehicleId)) {
        this.vehicleSystem.registerVehicle(merchant.vehicleId, "merchant", {
          start: origin.anchor,
          destination: destination.anchor,
          speed: this.truckSpeed,
        });
      }
      this.vehicleSystem.setDestination(merchant.vehicleId, destination.anchor);
      const tasked = this.vehicleSystem.vehicleOf(merchant.vehicleId);
      if (!tasked || tasked.state === "no-path") {
        // No road to the destination (or the truck never registered): refund
        // the cargo instead of stranding it on a phantom run.
        origin.market.addStock(candidate.good, loaded);
        continue;
      }
      merchant.originSettlementId = candidate.fromSettlementId;
      merchant.destinationSettlementId = candidate.toSettlementId;
      merchant.good = candidate.good;
      merchant.units = loaded;
      merchant.expectedMarginCents = candidate.expectedMarginCents;
      merchant.phase = "outbound";
      merchant.routeKey = key;
      busy.add(key);
    }
  }

  /** Records one completed sale in the bounded log and the optional recorder. */
  private recordTrade(record: TradeRecord): void {
    this.trades.push(Object.freeze({ ...record }));
    while (this.trades.length > DEFAULT_MAX_TRADE_RECORDS) {
      this.trades.shift();
    }
    this.recorder?.recordTrade({
      fromSettlementId: record.fromSettlementId,
      toSettlementId: record.toSettlementId,
      good: record.good,
      units: record.units,
      unitPriceCents: record.unitPriceCents,
    });
  }
}

/** The dedupe key of a route: direction plus good. */
function routeKey(candidate: TradeRouteCandidate): string {
  return `${candidate.fromSettlementId}\u2192${candidate.toSettlementId}:${candidate.good}`;
}
