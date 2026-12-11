import { beforeEach, describe, expect, it } from "vitest";
import type {
  Building,
  Citizen,
  Position,
} from "../../src/core/types/index.js";
import type { NavEdge, NavGraph } from "../../src/nav/types.js";
import { CitySimulation } from "../../src/sim/city/index.js";
import type { CitizenPhase } from "../../src/sim/city/types.js";
import { createWorld } from "../../src/sim/world.js";
import { OccupancyTracker } from "../../src/sim/occupancy.js";
import { travelActivity } from "../../src/sim/activities/travel/index.js";
import { resetPathCache } from "./fixtures.js";

/** Tick duration used to drive the simulation headlessly, in seconds. */
const DT = 0.1;

/** A small seeded population: enough decisions cheaply, no scale budget. */
const SEED = 7;
const POPULATION = 24;

/** The need urgency a citizen must reach before the loop lets them decide. */
const DECISION_THRESHOLD = 0.15;

/** Flat wage the city loop pays per completed work stay. */
const WORK_WAGE = 25;

beforeEach(() => {
  resetPathCache();
});

/** Builds a citizen entity directly, so the test controls every field. */
function makeCitizen(
  id: string,
  homeBuildingId: string | null,
  workBuildingId: string | null,
  position: Position
): Citizen {
  return {
    id,
    name: "Test Citizen",
    position,
    needs: {
      hunger: 0,
      thirst: 0,
      energy: 0,
      hygiene: 0,
      comfort: 0,
      social: 0,
      leisure: 0,
    },
    money: { amount: 0, currency: "USD" },
    currentActivity: null,
    homeBuildingId,
    workBuildingId,
  };
}

/** Drives `update` until the predicate holds or the time budget runs out. */
function driveUntil(
  update: () => void,
  predicate: () => boolean,
  maxSeconds: number
): void {
  let time = 0;
  while (time < maxSeconds) {
    update();
    time += DT;
    if (predicate()) {
      return;
    }
  }
}

describe("city lifecycle over a seeded city", () => {
  it("citizens cycle through idle, traveling, inside, arrive at doors, and get paid for work", () => {
    // The default assembled city: the same configuration the scale suite
    // drives, kept here at a bounded tick budget.
    const sim = new CitySimulation();
    const buildingById = new Map(
      sim.cityBuildings.map((building) => [building.entity.id, building.entity])
    );
    const prevMoney = new Map(
      sim.citizens.map((citizen) => [citizen.id, citizen.money.amount])
    );

    let prevPhases = new Map<string, CitizenPhase>();
    let idleToTraveling = 0;
    let travelingToInside = 0;
    let insideToIdle = 0;
    let wagesPaid = 0;

    for (let tick = 0; tick < 9000; tick += 1) {
      const states = sim.getCitizenStates();
      for (const state of states) {
        const prev = prevPhases.get(state.citizen.id);
        if (prev !== undefined && prev !== state.phase) {
          if (prev === "idle" && state.phase === "traveling") {
            idleToTraveling += 1;
          } else if (prev === "traveling" && state.phase === "inside") {
            travelingToInside += 1;
          } else if (prev === "inside" && state.phase === "idle") {
            insideToIdle += 1;
          }
        }

        // State invariants hold at every sampled moment: a citizen outside
        // carries no activity label, a traveler has a destination, and a
        // citizen inside stands exactly at that destination's entry door
        // with an open occupancy record naming the same building.
        if (state.phase === "idle") {
          expect(state.citizen.currentActivity).toBeNull();
        } else {
          expect(state.citizen.currentActivity).not.toBeNull();
        }
        if (state.phase === "traveling") {
          expect(state.destinationId).not.toBeNull();
        }
        if (state.phase === "inside") {
          expect(state.destinationId).not.toBeNull();
          const building = buildingById.get(state.destinationId ?? "");
          expect(building).toBeDefined();
          const dx = state.citizen.position.x - building!.entryPoint.x;
          const dy = state.citizen.position.y - building!.entryPoint.y;
          const dz = state.citizen.position.z - building!.entryPoint.z;
          expect(Math.hypot(dx, dy, dz)).toBeLessThan(1e-9);
          const record = sim.occupancy.getRecord(state.citizen.id);
          expect(record).not.toBeNull();
          expect(record!.buildingId).toBe(state.destinationId);
          expect(record!.exitTime).toBeNull();
        }
      }
      prevPhases = new Map(
        states.map((state) => [state.citizen.id, state.phase])
      );

      sim.update(DT);

      // A completed work stay credits exactly one flat wage, visible as a
      // +25 jump on an individual balance between samples.
      for (const citizen of sim.citizens) {
        const previous = prevMoney.get(citizen.id) ?? 0;
        if (citizen.money.amount - previous === WORK_WAGE) {
          wagesPaid += 1;
        }
        prevMoney.set(citizen.id, citizen.money.amount);
      }
    }

    // The full cycle genuinely happened, across many citizens.
    expect(idleToTraveling).toBeGreaterThan(0);
    expect(travelingToInside).toBeGreaterThan(0);
    expect(insideToIdle).toBeGreaterThan(0);

    const stats = sim.getDecisionStats();
    expect(stats.totalDecisions).toBeGreaterThan(50);
    expect(stats.staysCompleted).toBeGreaterThan(20);
    // Decisions responded to different needs: several activities were chosen.
    expect(Object.keys(stats.byActivity).length).toBeGreaterThanOrEqual(3);

    // Employees worked and were paid: at least one wage landed during the run.
    expect(wagesPaid).toBeGreaterThan(0);

    // Nobody leaked: every open occupancy record belongs to a citizen whose
    // phase is "inside" right now, and vice versa — one record per citizen.
    const states = sim.getCitizenStates();
    const insideIds = new Set(
      states
        .filter((state) => state.phase === "inside")
        .map((state) => state.citizen.id)
    );
    const openRecords = sim.occupancy
      .getHistory()
      .filter((record) => record.exitTime === null);
    expect(openRecords.length).toBe(insideIds.size);
    for (const record of openRecords) {
      expect(insideIds.has(record.citizenId)).toBe(true);
    }
    const history = sim.occupancy.getHistory();
    expect(history.some((record) => record.exitTime !== null)).toBe(true);
    for (const record of history) {
      if (record.exitTime !== null) {
        expect(record.exitTime).toBeGreaterThanOrEqual(record.entryTime);
      }
    }
  }, 120_000);

  it("decisions wait for need growth, then stays relieve the needs that drove them", () => {
    const sim = new CitySimulation({ seed: SEED, population: POPULATION });

    const globalMaxNeed = (): number => {
      let max = 0;
      for (const state of sim.getCitizenStates()) {
        for (const value of Object.values(state.citizen.needs)) {
          max = Math.max(max, value);
        }
      }
      return max;
    };

    // Before anybody decides, no need may have crossed the decision floor:
    // the first decision can only happen once a need grows past it.
    let firstDecisionTick = -1;
    for (let tick = 0; tick < 3000 && firstDecisionTick < 0; tick += 1) {
      expect(globalMaxNeed()).toBeLessThan(DECISION_THRESHOLD);
      sim.update(DT);
      if (sim.getDecisionStats().totalDecisions > 0) {
        firstDecisionTick = tick;
      }
    }
    expect(firstDecisionTick).toBeGreaterThanOrEqual(0);
    expect(globalMaxNeed()).toBeGreaterThanOrEqual(DECISION_THRESHOLD);

    // Continue the day, sampling needs: genuine relief events appear as
    // drops between samples, and needs really grew urgent along the way.
    let prevSnapshot: Map<string, number> | null = null;
    let reliefEvents = 0;
    let maxNeedSeen = 0;
    for (let tick = 0; tick < 12000; tick += 1) {
      sim.update(DT);
      if (tick % 100 === 0) {
        const snapshot = new Map<string, number>();
        for (const state of sim.getCitizenStates()) {
          for (const [key, value] of Object.entries(state.citizen.needs)) {
            const id = `${state.citizen.id}:${key}`;
            snapshot.set(id, value);
            maxNeedSeen = Math.max(maxNeedSeen, value);
            const previous = prevSnapshot?.get(id);
            if (previous !== undefined && previous - value >= 0.05) {
              reliefEvents += 1;
            }
          }
        }
        prevSnapshot = snapshot;
      }
    }

    expect(maxNeedSeen).toBeGreaterThanOrEqual(0.3);
    // Needs never decay on their own: a sampled drop can only come from stay
    // relief, so relief events prove completed stays actually relieved them.
    expect(reliefEvents).toBeGreaterThanOrEqual(3);
    const byActivity = sim.getDecisionStats().byActivity;
    expect(Object.keys(byActivity).length).toBeGreaterThanOrEqual(2);
  }, 90_000);

  it("the loop keeps deciding and completing stays from daytime and overnight starts", () => {
    for (const startHour of [8, 22]) {
      const sim = new CitySimulation({
        seed: SEED,
        population: POPULATION,
        startHour,
      });

      for (let tick = 0; tick < 9000; tick += 1) {
        sim.update(DT);
      }

      // Starting overnight does not freeze the city: once venues open again
      // the loop keeps producing decisions and completed stays, and the
      // failure cooldowns bound how fast citizens retry closed ones.
      const stats = sim.getDecisionStats();
      expect(stats.totalDecisions).toBeGreaterThan(0);
      expect(stats.staysCompleted).toBeGreaterThan(0);

      // Occupancy never leaks across the whole run: every open record
      // belongs to a citizen whose phase is "inside" right now.
      const states = sim.getCitizenStates();
      const insideIds = new Set(
        states
          .filter((state) => state.phase === "inside")
          .map((state) => state.citizen.id)
      );
      const openRecords = sim.occupancy
        .getHistory()
        .filter((record) => record.exitTime === null);
      expect(openRecords.length).toBe(insideIds.size);
      for (const record of openRecords) {
        expect(insideIds.has(record.citizenId)).toBe(true);
      }
    }
  }, 120_000);
});

describe("travel seams: capacity enforcement and failed-navigation recovery", () => {
  it("a full venue refuses the walk, recovery lands at an open alternate, and retarget completes once the seat frees", () => {
    const world = createWorld();
    const tracker = new OccupancyTracker();
    const home = world.buildings[0];
    // One seat only: the store is full the moment its occupant walks in.
    const store: Building = { ...world.buildings[1], capacity: 1 };
    const occupant = makeCitizen("occupant-1", home.id, null, {
      ...store.entryPoint,
    });
    expect(tracker.enterBuilding(occupant, store, 0)).toBe(true);

    const traveler = makeCitizen("traveler-1", home.id, null, {
      ...home.entryPoint,
    });
    const travel = travelActivity(traveler, {
      navGraph: world.navGraph,
      buildings: [home, store],
      destinationId: store.id,
      tracker,
      walkSpeed: 3,
    });

    // The full destination triggers recovery toward the open alternate
    // instead of forcing entry: the traveler ends at home's door and the
    // store's occupancy never changes.
    let time = 0;
    driveUntil(
      () => {
        time += DT;
        travel.update(DT, time);
      },
      () => travel.isTerminal,
      30
    );
    expect(travel.hasArrived).toBe(true);
    expect(travel.destinationBuilding?.id).toBe(home.id);
    expect(traveler.position).toEqual(home.entryPoint);
    expect(tracker.getOccupants(store)).toEqual([occupant.id]);
    expect(tracker.isOccupied(traveler.id)).toBe(false);

    // Freeing the seat lets a fresh walk complete: the traveler reaches the
    // store's door exactly and may now enter within capacity.
    expect(tracker.exitBuilding(occupant, store, time)).toBe(true);
    expect(travel.retarget(store.id)).toBe(true);
    driveUntil(
      () => {
        time += DT;
        travel.update(DT, time);
      },
      () => travel.hasArrived,
      30
    );
    expect(travel.hasArrived).toBe(true);
    expect(traveler.position).toEqual(store.entryPoint);
    expect(tracker.enterBuilding(traveler, store, time)).toBe(true);
    expect(tracker.getOccupants(store)).toContain(traveler.id);
  });

  it("an unreachable destination fails terminally without moving the citizen, and a repaired route recovers", () => {
    const world = createWorld();
    const graph = world.navGraph;
    const store = world.buildings[1];
    const roadEdge = graph.edges.find((edge) => edge.kind === "road");
    expect(roadEdge).toBeDefined();

    // The same graph with its single road edge removed: the two halves of
    // the city are disconnected, so the store cannot be reached.
    const brokenGraph: NavGraph = {
      nodes: [...graph.nodes],
      edges: graph.edges.filter((edge) => edge.id !== roadEdge!.id),
    };

    const startPos = { ...world.citizen.position };
    const travel = travelActivity(world.citizen, {
      navGraph: brokenGraph,
      buildings: [store],
      destinationId: store.id,
    });

    // Terminal failure: no candidate remains, the citizen stays put, and
    // further updates are inert.
    expect(travel.isTerminal).toBe(true);
    expect(travel.currentPhase).toBe("failed");
    expect(travel.lastRecoveryReason).toBe("unreachable");
    expect(travel.failureReason).toBe("no-alternative-destination");
    expect(world.citizen.position).toEqual(startPos);
    for (let i = 0; i < 10; i += 1) {
      travel.update(DT, i * DT);
    }
    expect(world.citizen.position).toEqual(startPos);

    // Repair the route: the same activity object retargets, the walk runs
    // again, and the citizen arrives at the store's door.
    (brokenGraph.edges as NavEdge[]).push(roadEdge!);
    resetPathCache();
    expect(travel.retarget(store.id)).toBe(true);
    let time = 0;
    driveUntil(
      () => {
        time += DT;
        travel.update(DT, time);
      },
      () => travel.hasArrived,
      30
    );
    expect(travel.hasArrived).toBe(true);
    expect(world.citizen.position).toEqual(store.entryPoint);
    expect(travel.arrivalTime).toBeCloseTo(time, 5);
  });
});
