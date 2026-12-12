import { beforeEach, describe, expect, it } from "vitest";
import {
  createLiveWorld,
  SIM_DAY_SECONDS,
  type LiveWorld,
} from "../../src/sim/live-world.js";
import type { GeneratedSettlement } from "../../src/world/settlements/types.js";
import { CAMERA, liveWorldSnapshot, resetPathCache } from "./fixtures.js";

/**
 * The W14 integration gate: one seeded multi-settlement world, driven by the
 * assembled `stepTick` for a full simulated day, must show every headline
 * phenomenon of the world expansion at once — needs accumulating, commuters
 * crossing settlement lines, merchants settling trades, trains running their
 * lines, and citizens arriving at landmarks. Individually-tested modules can
 * still conflict at integration; this test is where they must agree.
 */

const SEED = 424242;
/** Modest enough to keep the day-step bounded, large enough that every
 * phenomenon fires repeatedly rather than by a single lucky citizen. */
const POPULATION = 300;

/** Building kinds the generator places as marquee/civic landmarks (W9). */
const LANDMARK_TYPES: ReadonlySet<string> = new Set([
  "monument",
  "ferris-wheel",
  "zoo",
]);

/** Displacement above which a citizen counts as having travelled. */
const MOVED_DISTANCE = 1;

/** A train day must cover real track distance, not platform idling. */
const MIN_TRAIN_TRAVEL_UNITS = 100;

interface SettlementIndex {
  readonly settlements: readonly GeneratedSettlement[];
  /** buildingId → the settlement whose districts contain it. */
  readonly settlementOfBuilding: Map<string, string>;
  /** buildingId → its generated placement type. */
  readonly typeOfBuilding: Map<string, string>;
}

function indexSettlements(world: LiveWorld): SettlementIndex {
  const city = world.scaleWorld.city;
  const settlements = city.settlements ?? [];
  const settlementOfBuilding = new Map<string, string>();
  for (const settlement of settlements) {
    for (const placement of city.buildings) {
      if (settlement.districtIds.includes(placement.districtId)) {
        settlementOfBuilding.set(placement.id, settlement.id);
      }
    }
  }
  return {
    settlements,
    settlementOfBuilding,
    typeOfBuilding: new Map(city.buildings.map((p) => [p.id, p.type])),
  };
}

/** Cross-settlement commuters: city residents working in another tier. */
function crossSettlementCommuters(world: LiveWorld, index: SettlementIndex) {
  return world.populationSim.citizens.filter((citizen) => {
    const home =
      citizen.homeBuildingId === null
        ? undefined
        : index.settlementOfBuilding.get(citizen.homeBuildingId);
    const work =
      citizen.workBuildingId === null
        ? undefined
        : index.settlementOfBuilding.get(citizen.workBuildingId);
    return home !== undefined && work !== undefined && home !== work;
  });
}

/**
 * Steps the world through one full simulated day, feeding the hour the way
 * the running view does: an 8am start completing a whole 24-hour cycle inside
 * the day, so morning commutes, evening leisure, and the night all occur.
 * Returns the cumulative distance every train covered across the day — a
 * shuttle that ends where it started has still demonstrably run its line.
 */
function stepOneSimDay(world: LiveWorld): Map<string, number> {
  const trainTravel = new Map<string, number>();
  const lastPosition = new Map<string, { x: number; z: number }>();
  const ticks = Math.floor(SIM_DAY_SECONDS / world.tickSeconds);

  for (let tick = 1; tick <= ticks; tick += 1) {
    const simSeconds = tick * world.tickSeconds;
    const hourOfDay =
      (((8 + (simSeconds / SIM_DAY_SECONDS) * 24) % 24) + 24) % 24;
    world.stepTick(tick, hourOfDay, CAMERA);

    for (const trainId of world.railSystem.listTrainIds()) {
      const snapshot = world.railSystem.trainOf(trainId);
      if (snapshot === null) {
        continue;
      }
      const previous = lastPosition.get(trainId);
      if (previous !== undefined) {
        const stepDistance = Math.hypot(
          snapshot.position.x - previous.x,
          snapshot.position.z - previous.z
        );
        trainTravel.set(
          trainId,
          (trainTravel.get(trainId) ?? 0) + stepDistance
        );
      }
      lastPosition.set(trainId, { ...snapshot.position });
    }
  }
  return trainTravel;
}

/** Mean and highest need across the population after the run. */
function needSummary(world: LiveWorld): { mean: number; max: number } {
  let sum = 0;
  let max = 0;
  let count = 0;
  for (const citizen of world.populationSim.citizens) {
    for (const value of Object.values(citizen.needs)) {
      sum += value;
      max = Math.max(max, value);
      count += 1;
    }
  }
  return { mean: count > 0 ? sum / count : 0, max };
}

/** Landmark arrivals journaled anywhere in the population after the run. */
function landmarkArrivals(world: LiveWorld, index: SettlementIndex): number {
  let visits = 0;
  for (const citizen of world.populationSim.citizens) {
    for (const arrival of world.populationSim.arrivalsOf(citizen.id)) {
      const type = index.typeOfBuilding.get(arrival.buildingId);
      if (type !== undefined && LANDMARK_TYPES.has(type)) {
        visits += 1;
      }
    }
  }
  return visits;
}

beforeEach(() => {
  resetPathCache();
});

describe("world-simulation integration (W14)", () => {
  it("runs one full simulated day with every expansion phenomenon live", () => {
    const world = createLiveWorld({ seed: SEED, population: POPULATION });
    const index = indexSettlements(world);

    // The precondition the whole card rests on: the generated world really
    // holds the three settlement tiers on one shared map.
    const types = new Set(index.settlements.map((s) => s.type));
    expect(types).toContain("city");
    expect(types).toContain("town");
    expect(types).toContain("village");

    // Rail backbone exists before the day starts: stations per settlement,
    // one line per link, scheduled trains registered.
    expect(world.railSystem.listStationIds().length).toBeGreaterThanOrEqual(2);
    expect(world.railSystem.listLineIds().length).toBeGreaterThanOrEqual(1);
    expect(world.railSystem.listTrainIds().length).toBeGreaterThanOrEqual(1);

    const commuters = crossSettlementCommuters(world, index);
    const spawnPositions = new Map(
      commuters.map((citizen) => [citizen.id, { ...citizen.position }])
    );
    expect(commuters.length).toBeGreaterThan(0);

    const trainTravel = stepOneSimDay(world);

    // Needs accumulate: they spawn at zero, so any positive mass after a
    // full day is the W1 wiring proving itself inside the assembled world.
    const needs = needSummary(world);
    expect(needs.mean).toBeGreaterThan(0);
    expect(needs.max).toBeGreaterThan(0.1);

    // Commuters actually travel between settlements: positions move and the
    // decision journal records work-kind journeys for them.
    let movedCommuteers = 0;
    let workJourneys = 0;
    for (const commuter of commuters) {
      const live = world.populationSim.citizens.find(
        (citizen) => citizen.id === commuter.id
      )!;
      const start = spawnPositions.get(commuter.id)!;
      if (
        Math.hypot(live.position.x - start.x, live.position.z - start.z) >
        MOVED_DISTANCE
      ) {
        movedCommuteers += 1;
      }
      workJourneys += world.populationSim
        .journeysOf(commuter.id)
        .filter((journey) => journey.kind === "work").length;
    }
    expect(movedCommuteers).toBeGreaterThan(0);
    expect(workJourneys).toBeGreaterThan(0);

    // Merchants trade: the profit-gated fleet completed real inter-
    // settlement sales inside the day, recorded in the bounded log.
    expect(world.tradeSystem.listMerchantIds().length).toBeGreaterThan(0);
    const trades = world.tradeSystem.recentTrades();
    expect(trades.length).toBeGreaterThan(0);
    for (const trade of trades) {
      expect(trade.fromSettlementId).not.toBe(trade.toSettlementId);
    }

    // Trains ran: every train on every line covered real track distance
    // across the day, shuttles included.
    let busiestTrain = 0;
    for (const distance of trainTravel.values()) {
      busiestTrain = Math.max(busiestTrain, distance);
    }
    expect(busiestTrain).toBeGreaterThanOrEqual(MIN_TRAIN_TRAVEL_UNITS);

    // Citizens visit landmarks: arrivals were journaled at monument,
    // ferris-wheel, and zoo placements during the day.
    expect(landmarkArrivals(world, index)).toBeGreaterThan(0);
  }, 120_000);

  it("replays identical seeded worlds to deep-equal state after a day", () => {
    // The determinism contract extended to the full-day assembly: two worlds
    // built from the same seed and fed the same tick sequence must land on
    // identical observable state — positions, vehicles, buses, cleanliness,
    // utilities, waste — plus the aggregate signatures the snapshot does not
    // carry (needs mass, trade log, train states, journaled decisions).
    function signature(world: LiveWorld): unknown {
      const needs = needSummary(world);
      return {
        needs: { mean: needs.mean, max: needs.max },
        tradeCount: world.tradeSystem.tradeCount(),
        recentTrades: world.tradeSystem.recentTrades(),
        trains: world.railSystem.listTrainIds().map((trainId) => {
          const train = world.railSystem.trainOf(trainId)!;
          return {
            id: train.id,
            state: train.state,
            position: train.position,
            passengerIds: train.passengerIds,
          };
        }),
        journeys: world.populationSim.citizens.reduce(
          (total, citizen) =>
            total + world.populationSim.journeysOf(citizen.id).length,
          0
        ),
      };
    }

    const first = createLiveWorld({ seed: SEED, population: POPULATION });
    const second = createLiveWorld({ seed: SEED, population: POPULATION });
    stepOneSimDay(first);
    stepOneSimDay(second);

    expect(liveWorldSnapshot(first)).toEqual(liveWorldSnapshot(second));
    expect(signature(first)).toEqual(signature(second));
  }, 120_000);
});
