import { describe, expect, it } from "vitest";
import { FOOD, WATER } from "../../src/core/types/index.js";
import type { Position } from "../../src/core/types/index.js";
import { EconomicEventRecorder } from "../../src/sim/events/economic/index.js";
import { createScaleCityWorld } from "../../src/sim/population.js";
import { TradeSystem } from "../../src/sim/trade/index.js";
import type { TradeSystemOptions } from "../../src/sim/trade/index.js";
import { VehicleSystem } from "../../src/sim/vehicles/index.js";
import { buildSettlementLinks } from "../../src/world/settlements/links.js";
import type { GeneratedSettlement } from "../../src/world/settlements/types.js";

/**
 * Inter-settlement trade, driven headlessly over the real generated region:
 * three settlements on one road grid, markets seeded so the village holds a
 * food surplus and the city burns through its share. The tests walk a full
 * merchant round trip tick by tick — dispatch, road travel, sale, return —
 * and assert what an observer sees: margins, price movements, recorded
 * events, and identical states from identical seeds.
 */

const SEED = 424242;
const DT = 0.5;
/** Brisk enough that a cross-region round trip finishes well inside the bound. */
const MAX_TICKS = 600;

interface Rig {
  readonly world: ReturnType<typeof createScaleCityWorld>;
  readonly vehicleSystem: VehicleSystem;
  readonly recorder: EconomicEventRecorder;
  readonly trade: TradeSystem;
  readonly villageId: string;
  readonly capitalId: string;
  readonly settlements: readonly GeneratedSettlement[];
}

function settlementCenter(settlement: GeneratedSettlement): Position {
  return {
    x: (settlement.bounds.minX + settlement.bounds.maxX) / 2,
    y: 0,
    z: (settlement.bounds.minZ + settlement.bounds.maxZ) / 2,
  };
}

/**
 * A region rigged for one obvious trade: every settlement demands food and
 * water, the village stocks a food surplus with a farm feeding it, the city
 * and the town sit below their food windows, and water stocks are balanced
 * everywhere so only the food corridor ever shows a margin.
 */
function buildRig(overrides: Partial<TradeSystemOptions> = {}): Rig {
  const world = createScaleCityWorld({ seed: SEED, population: 40 });
  const settlements = world.city.settlements ?? [];
  const village = settlements.find((s) => s.type === "village");
  const capital = settlements.find((s) => s.type === "city");
  if (!village || !capital) {
    throw new Error("the scale world must declare a city and a village");
  }

  const vehicleSystem = new VehicleSystem(world.navGraph);
  const recorder = new EconomicEventRecorder();
  const trade = new TradeSystem({
    vehicleSystem,
    links: buildSettlementLinks(world.city),
    recorder,
    cargoCapacity: 100,
    maxMerchants: 1,
    ...overrides,
  });

  for (const settlement of settlements) {
    trade.registerSettlement(settlement.id, {
      position: settlementCenter(settlement),
      populationTarget: settlement.populationTarget,
    });
    trade.setDemandRate(settlement.id, FOOD, 2);
    trade.setDemandRate(settlement.id, WATER, 1);
    trade.seedStock(settlement.id, WATER, 100);
    // Food: the village holds the surplus with a farm behind it; the city
    // has burned deepest into its share, so the capital corridor is the
    // unambiguous best margin, and no other settlement ships.
    trade.seedStock(
      settlement.id,
      FOOD,
      settlement.id === village.id
        ? 150
        : settlement.id === capital.id
          ? 20
          : 60
    );
  }
  trade.setProductionRate(village.id, FOOD, 2);
  trade.registerFleet();

  return {
    world,
    vehicleSystem,
    recorder,
    trade,
    villageId: village.id,
    capitalId: capital.id,
    settlements,
  };
}

/** Every dispatched merchant must carry a strictly positive expected margin. */
function assertAllMarginsPositive(rig: Rig): void {
  for (const candidate of rig.trade.routeCandidates()) {
    expect(candidate.expectedMarginCents).toBeGreaterThan(0);
  }
  for (const merchantId of rig.trade.listMerchantIds()) {
    const merchant = rig.trade.merchantOf(merchantId)!;
    if (merchant.phase !== "idle") {
      expect(merchant.expectedMarginCents).toBeGreaterThan(0);
    }
  }
}

describe("inter-settlement trade (headless)", () => {
  it("tracks demand for at least two goods and a food surplus per settlement", () => {
    const rig = buildRig();

    for (const settlementId of rig.trade.listSettlementIds()) {
      const market = rig.trade.marketOf(settlementId)!;
      const demanded = Object.entries(market.demandRate).filter(
        ([, rate]) => rate > 0
      );
      // Non-zero tracked demand for at least two goods, everywhere.
      expect(demanded.length).toBeGreaterThanOrEqual(2);
      expect(market.demandRate[FOOD]).toBeGreaterThan(0);
      expect(market.demandRate[WATER]).toBeGreaterThan(0);
    }

    // The village holds a real surplus and produces the good it ships.
    expect(rig.trade.surplusOf(rig.villageId, FOOD)!).toBeGreaterThan(0);
    const villageMarket = rig.trade.marketOf(rig.villageId)!;
    expect(villageMarket.productionRate[FOOD]).toBeGreaterThan(0);
    expect(villageMarket.stock[FOOD]!).toBeGreaterThan(0);
    // The city sits below its window: it needs the shipment.
    const capitalMarket = rig.trade.marketOf(rig.capitalId)!;
    expect(capitalMarket.stock[FOOD]!).toBeLessThan(
      2 * (capitalMarket.demandRate[FOOD] ?? 0) * 60
    );
  });

  it("drives a full profitable merchant round trip: load, travel, sell, return", () => {
    const rig = buildRig();
    const { trade, vehicleSystem, recorder } = rig;

    // A profitable candidate exists before anything moves, and every one of
    // them passes the gate.
    expect(trade.routeCandidates().length).toBeGreaterThan(0);
    assertAllMarginsPositive(rig);

    const villagePriceBefore = trade.marketOf(rig.villageId)!.prices[FOOD]!;
    const capitalPriceBefore = trade.marketOf(rig.capitalId)!.prices[FOOD]!;
    const runsAtStart = trade.completedRunCount();
    let lastVillagePrice = villagePriceBefore;

    let dispatchTick = -1;
    let saleTick = -1;
    let returnTick = -1;
    let merchantId = "";
    let dispatched = false;
    let prevCapitalPrice = capitalPriceBefore;
    let prevCapitalStock = trade.marketOf(rig.capitalId)!.stock[FOOD] ?? 0;
    let soldUnits = 0;
    let sawTravel = false;
    let dispatchPosition: Position | null = null;

    for (let tick = 1; tick <= MAX_TICKS; tick++) {
      vehicleSystem.advance(DT);
      trade.advance(DT);

      if (!dispatched) {
        const active = trade
          .listMerchantIds()
          .map((id) => trade.merchantOf(id)!)
          .find((m) => m.phase !== "idle");
        if (active) {
          dispatched = true;
          dispatchTick = tick;
          merchantId = active.merchantId;
          dispatchPosition = vehicleSystem.vehicleOf(
            active.vehicleId
          )!.position;
          // AC3: the dispatched run carries a positive expected margin and
          // ships from the surplus village toward the deficit city.
          expect(active.expectedMarginCents).toBeGreaterThan(0);
          expect(active.originSettlementId).toBe(rig.villageId);
          expect(active.destinationSettlementId).toBe(rig.capitalId);
          expect(active.good).toBe(FOOD);
          expect(active.units).toBeGreaterThan(0);
          // AC4 at the origin: buying the surplus out raised scarcity, so
          // the village price moved up within the dispatching tick.
          const villagePriceNow = trade.marketOf(rig.villageId)!.prices[FOOD]!;
          expect(villagePriceNow).toBeGreaterThanOrEqual(lastVillagePrice);
          expect(villagePriceNow).toBeGreaterThan(villagePriceBefore * 0.999);
          lastVillagePrice = villagePriceNow;
          assertAllMarginsPositive(rig);
        }
        continue;
      }
      lastVillagePrice = trade.marketOf(rig.villageId)!.prices[FOOD]!;

      // The truck really drives the road network under the merchant purpose.
      const truck = vehicleSystem.vehicleOf(
        trade.merchantOf(merchantId)!.vehicleId
      )!;
      expect(truck.purpose).toBe("merchant");
      if (
        !sawTravel &&
        dispatchPosition !== null &&
        (Math.abs(truck.position.x - dispatchPosition.x) > 1 ||
          Math.abs(truck.position.z - dispatchPosition.z) > 1)
      ) {
        sawTravel = true;
      }

      const capitalPrice = trade.marketOf(rig.capitalId)!.prices[FOOD]!;
      const capitalStock = trade.marketOf(rig.capitalId)!.stock[FOOD] ?? 0;
      if (saleTick === -1 && trade.tradeCount() > 0) {
        saleTick = tick;
        soldUnits = trade.recentTrades(1)[0].units;
        // AC4: selling raised local supply and lowered the price.
        expect(capitalStock).toBeGreaterThan(prevCapitalStock);
        expect(capitalPrice).toBeLessThan(prevCapitalPrice);
      }
      prevCapitalPrice = capitalPrice;
      prevCapitalStock = capitalStock;

      if (
        saleTick !== -1 &&
        returnTick === -1 &&
        trade.completedRunCount() > runsAtStart
      ) {
        // The run closed its full cycle: back home after the sale.
        returnTick = tick;
        break;
      }
    }

    // AC2: the round trip happened in order — dispatched, sold, home again.
    expect(dispatchTick).toBeGreaterThan(0);
    expect(saleTick).toBeGreaterThan(dispatchTick);
    expect(returnTick).toBeGreaterThan(saleTick);
    expect(sawTravel).toBe(true);
    expect(soldUnits).toBeGreaterThan(0);

    // AC4 at the origin: buying the surplus out raised scarcity and price —
    // the dispatching tick alone lifted the village off its glut floor.
    expect(lastVillagePrice).toBeGreaterThan(villagePriceBefore);
    expect(capitalPriceBefore).toBeGreaterThan(0);

    // AC5: the sale is inspectable in the bounded trade log and mirrored
    // into the M3.16 economic event recorder.
    const trades = trade.recentTrades();
    expect(trades.length).toBeGreaterThanOrEqual(1);
    const sale = trades[0];
    expect(sale.fromSettlementId).toBe(rig.villageId);
    expect(sale.toSettlementId).toBe(rig.capitalId);
    expect(sale.good).toBe(FOOD);
    expect(sale.units).toBe(soldUnits);
    expect(sale.totalCents).toBe(Math.round(sale.units * sale.unitPriceCents));
    const events = recorder
      .recent()
      .filter((event) => event.type === "trade-completed");
    expect(events.length).toBe(trades.length);
    expect(events[0].fromSettlementId).toBe(sale.fromSettlementId);
    expect(events[0].toSettlementId).toBe(sale.toSettlementId);
    expect(events[0].good).toBe(FOOD);
    expect(events[0].units).toBe(sale.units);
    expect(events[0].unitPriceCents).toBe(sale.unitPriceCents);
  });

  it("never dispatches a loss-making route", () => {
    // Haul costs dwarf any price gap: no candidate can pass the gate.
    const rig = buildRig({ transportCostPerUnitDistance: 50 });
    expect(rig.trade.routeCandidates()).toEqual([]);

    for (let tick = 0; tick < 200; tick++) {
      rig.vehicleSystem.advance(DT);
      rig.trade.advance(DT);
    }

    expect(rig.trade.routeCandidates()).toEqual([]);
    for (const merchantId of rig.trade.listMerchantIds()) {
      expect(rig.trade.merchantOf(merchantId)!.phase).toBe("idle");
    }
    expect(rig.trade.tradeCount()).toBe(0);
    expect(rig.trade.recentTrades()).toEqual([]);
  });

  it("moves prices with the trades: the destination price falls on the sale", () => {
    const rig = buildRig();
    const { trade, vehicleSystem } = rig;

    const run = (): { before: number; after: number } => {
      let before = 0;
      let after = 0;
      let seen = false;
      for (let tick = 0; tick < MAX_TICKS; tick++) {
        before = trade.marketOf(rig.capitalId)!.prices[FOOD]!;
        vehicleSystem.advance(DT);
        trade.advance(DT);
        after = trade.marketOf(rig.capitalId)!.prices[FOOD]!;
        if (!seen && trade.tradeCount() > 0) {
          seen = true;
          // The sale landed this tick: the price ended lower than it started.
          return { before, after };
        }
      }
      throw new Error("no trade completed within the tick bound");
    };

    const { before, after } = run();
    expect(after).toBeLessThan(before);
  });

  it("preserves determinism: the same seed twice yields identical states", () => {
    const snapshotAt = (rig: Rig, tick: number): unknown => ({
      tick,
      markets: rig.trade
        .listSettlementIds()
        .map((id) => rig.trade.marketOf(id)),
      merchants: rig.trade
        .listMerchantIds()
        .map((id) => rig.trade.merchantOf(id)),
      trades: rig.trade.recentTrades(),
      completedRuns: rig.trade.completedRunCount(),
      events: rig.recorder.recent(),
    });

    const trace = (): unknown[] => {
      const rig = buildRig();
      const points: unknown[] = [];
      for (let tick = 1; tick <= 300; tick++) {
        rig.vehicleSystem.advance(DT);
        rig.trade.advance(DT);
        if (tick % 50 === 0) {
          points.push(snapshotAt(rig, tick));
        }
      }
      return points;
    };

    expect(trace()).toEqual(trace());
  });

  it("leaves single-settlement worlds inert", () => {
    const vehicleSystem = new VehicleSystem(
      createScaleCityWorld({ seed: SEED, population: 8 }).navGraph
    );
    const trade = new TradeSystem({ vehicleSystem });
    trade.registerSettlement("solo", {
      position: { x: 0, y: 0, z: 0 },
      populationTarget: 10,
    });
    trade.registerFleet();

    expect(trade.listMerchantIds()).toEqual([]);
    expect(trade.routeCandidates()).toEqual([]);
    for (let tick = 0; tick < 20; tick++) {
      vehicleSystem.advance(DT);
      trade.advance(DT);
    }
    expect(trade.tradeCount()).toBe(0);
    expect(trade.marketOf("solo")).not.toBeNull();
  });
});
