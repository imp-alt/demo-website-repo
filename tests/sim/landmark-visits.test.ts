import { describe, expect, it } from "vitest";
import {
  decideActivity,
  type DecisionContext,
} from "../../src/sim/decision/index.js";
import { DISTRICT_PROFILES } from "../../src/world/districts/profiles.js";
import {
  isVenueOpenAt,
  venueHoursOf,
} from "../../src/buildings/venue-hours.js";
import { createFerrisWheel } from "../../src/buildings/ferris-wheel.js";
import { FERRIS_WHEEL_HOURS } from "../../src/buildings/ferris-wheel-types.js";
import { createZoo } from "../../src/buildings/zoo.js";
import { ZOO_HOURS } from "../../src/buildings/zoo-types.js";
import { createBuilding } from "../../src/sim/buildings.js";
import { CitySimulation } from "../../src/sim/city/index.js";
import type { WorldDefinition } from "../../src/world/generation/types.js";
import type { NeedKey } from "../../src/sim/needs/index.js";

const ZERO_NEEDS: Record<NeedKey, number> = {
  hunger: 0,
  thirst: 0,
  energy: 0,
  hygiene: 0,
  comfort: 0,
  social: 0,
  leisure: 0,
};

const ORIGIN = { x: 0, y: 0, z: 0 };

/** Landmark placement kinds gated by operating hours or visited here. */
const LANDMARK_TYPES: readonly string[] = ["monument", "ferris-wheel", "zoo"];

/** Candidates mixing landmark venues with a commercial host and a home. */
const MIXED_CANDIDATES = [
  { id: "monument-1", type: "civic" },
  { id: "ferris-wheel-1", type: "civic" },
  { id: "zoo-1", type: "civic" },
  { id: "diner", type: "commercial" },
];

const LANDMARK_IDS = ["monument-1", "ferris-wheel-1", "zoo-1"];

function makeContext(
  overrides: Partial<DecisionContext> = {}
): DecisionContext {
  return {
    needs: { ...ZERO_NEEDS },
    personality: null,
    homeBuildingId: null,
    workBuildingId: null,
    money: 100,
    candidates: MIXED_CANDIDATES,
    seed: 1,
    decisionIndex: 0,
    ...overrides,
  };
}

/** True when the park-district schedule admits visitors at `hour`. */
function parkOpenAt(hour: number): boolean {
  return DISTRICT_PROFILES.park.schedule.some(
    (band) => band.open && hour >= band.startHour && hour < band.endHour
  );
}

describe("landmark operating hours", () => {
  it("keeps ferris-wheel and zoo windows inside the park district's open bands", () => {
    for (const [name, hours] of [
      ["ferris wheel", FERRIS_WHEEL_HOURS],
      ["zoo", ZOO_HOURS],
    ] as const) {
      expect(hours.startHour, name).toBeLessThan(hours.endHour);
      for (let h = hours.startHour; h < hours.endHour; h++) {
        expect(parkOpenAt(h), `${name} open at hour ${String(h)}`).toBe(true);
      }
      // The venue adds no opening the district does not already admit:
      // outside its window the venue gate is shut.
      expect(isVenueOpenAt(hours, hours.endHour), name).toBe(false);
      expect(isVenueOpenAt(hours, hours.startHour - 1), name).toBe(false);
    }
  });

  it("gates each hour inclusively at the start and exclusively at the end", () => {
    expect(isVenueOpenAt(ZOO_HOURS, 8)).toBe(true);
    expect(isVenueOpenAt(ZOO_HOURS, 17.9)).toBe(true);
    expect(isVenueOpenAt(ZOO_HOURS, 18)).toBe(false);
    expect(isVenueOpenAt(ZOO_HOURS, 3)).toBe(false);
    expect(isVenueOpenAt(FERRIS_WHEEL_HOURS, 10)).toBe(true);
    expect(isVenueOpenAt(FERRIS_WHEEL_HOURS, 20.5)).toBe(true);
    expect(isVenueOpenAt(FERRIS_WHEEL_HOURS, 21)).toBe(false);
    // Hours fold into the day: 34 resolves to 10.
    expect(isVenueOpenAt(FERRIS_WHEEL_HOURS, 34)).toBe(true);
  });

  it("publishes the hours on the entity so venue gating can read them", () => {
    const wheel = createFerrisWheel("wheel-1", ORIGIN, 60, 3);
    const zoo = createZoo("zoo-1", ORIGIN, 240, 4);

    expect(wheel.hours).toEqual(FERRIS_WHEEL_HOURS);
    expect(zoo.hours).toEqual(ZOO_HOURS);
    expect(venueHoursOf(wheel)).toEqual(FERRIS_WHEEL_HOURS);
    expect(venueHoursOf(zoo)).toEqual(ZOO_HOURS);
    // Kinds without an operating schedule carry none.
    expect(
      venueHoursOf(createBuilding("office-1", "office", ORIGIN))
    ).toBeNull();

    // Building conventions shared with the other facilities.
    for (const venue of [wheel, zoo]) {
      expect(venue.type).toBe("civic");
      expect(venue.capacity).toBeGreaterThan(0);
      expect(venue.entryPoint.z).toBeGreaterThan(ORIGIN.z);
      expect(venue.exitPoint.z).toBeLessThan(ORIGIN.z);
    }
  });
});

describe("citizens choose landmarks through the real decision path", () => {
  it("picks a landmark destination when the leisure need is urgent", () => {
    const needs = { ...ZERO_NEEDS, leisure: 0.9 };
    let landmarkPicks = 0;
    const trials = 30;
    for (let seed = 1; seed <= trials; seed++) {
      const decision = decideActivity(
        makeContext({ needs, seed, decisionIndex: seed })
      );
      expect(decision.activityId).toBe("leisure");
      expect(LANDMARK_IDS).toContain(decision.destinationBuildingId);
      if (LANDMARK_IDS.includes(decision.destinationBuildingId ?? "")) {
        landmarkPicks += 1;
      }
    }
    expect(landmarkPicks).toBe(trials);
  });

  it("excludes a venue shut by its operating hours from the destination pool", () => {
    const needs = { ...ZERO_NEEDS, leisure: 0.9 };
    for (let seed = 1; seed <= 20; seed++) {
      const decision = decideActivity(
        makeContext({
          needs,
          seed,
          closedBuildingIds: ["ferris-wheel-1"],
        })
      );
      expect(decision.activityId).toBe("leisure");
      expect(decision.destinationBuildingId).not.toBe("ferris-wheel-1");
    }
  });

  it("reports leisure shut out when every landmark venue is closed", () => {
    const decision = decideActivity(
      makeContext({
        needs: { ...ZERO_NEEDS, leisure: 0.9 },
        candidates: [
          { id: "ferris-wheel-1", type: "civic" },
          { id: "diner", type: "commercial" },
        ],
        closedBuildingIds: ["ferris-wheel-1"],
      })
    );
    const leisure = decision.scores.find(
      (score) => score.activityId === "leisure"
    );
    expect(leisure?.eligible).toBe(false);
    expect(leisure?.ineligibleReason).toContain("shut");
    expect(LANDMARK_IDS).not.toContain(decision.destinationBuildingId);
  });
});

describe("landmark visits in a running city", () => {
  // A compact single-city definition carrying every landmark kind in its
  // park district: the regional scale world places village farms, which the
  // city loop's entity factory does not build yet.
  const LANDMARK_CITY_DEFINITION: WorldDefinition = {
    id: "landmark-city",
    name: "Landmark City",
    map: { width: 220, depth: 220 },
    grid: {
      columns: 5,
      rows: 5,
      blockSize: 48,
      roadWidth: 8,
      jitterMax: 3,
    },
    districts: [
      {
        id: "old-town",
        kind: "residential",
        buildingTypes: ["house"],
        buildingsPerBlock: 4,
      },
      {
        id: "market-district",
        kind: "commercial",
        buildingTypes: ["grocery", "restaurant"],
        buildingsPerBlock: 2,
      },
      {
        id: "green-quarter",
        kind: "park",
        buildingTypes: ["recreation", "monument", "ferris-wheel", "zoo"],
        buildingsPerBlock: 2,
      },
      {
        id: "civic-center",
        kind: "public",
        buildingTypes: ["school", "medical"],
        buildingsPerBlock: 1,
      },
    ],
  };

  it("records citizens visiting landmarks over a seeded simulated day", () => {
    const sim = new CitySimulation({
      seed: 20260101,
      definition: LANDMARK_CITY_DEFINITION,
    });
    const landmarkKinds = new Set(LANDMARK_TYPES);
    const landmarkIds = new Set(
      sim.cityBuildings
        .filter((building) => landmarkKinds.has(building.kind))
        .map((building) => building.entity.id)
    );
    expect(landmarkIds.size).toBeGreaterThan(0);

    // One full simulated day at a quarter-second tick; a citizen counts as
    // one visit episode per uninterrupted trip toward a landmark.
    const DT = 0.25;
    const steps = Math.round(sim.secondsPerDay / DT);
    const enRoute = new Set<string>();
    let episodes = 0;
    for (let i = 0; i < steps; i++) {
      sim.update(DT);
      for (const state of sim.getCitizenStates()) {
        const atLandmark =
          state.phase !== "idle" &&
          state.destinationId !== null &&
          landmarkIds.has(state.destinationId);
        if (atLandmark) {
          if (!enRoute.has(state.citizen.id)) {
            enRoute.add(state.citizen.id);
            episodes += 1;
          }
        } else {
          enRoute.delete(state.citizen.id);
        }
      }
    }

    const population = sim.citizens.length;
    console.info(
      `[landmark-visits] seed 20260101: ${episodes} landmark visit episodes ` +
        `across ${String(population)} citizens in one simulated day ` +
        `(${(episodes / population).toFixed(3)} visits/citizen/day)`
    );
    expect(episodes).toBeGreaterThan(0);
  }, 120_000);
});
