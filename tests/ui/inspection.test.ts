import { describe, expect, it } from "vitest";
import { createScaleCityWorld } from "../../src/sim/population.js";
import { makeTickId, makeTickRate } from "../../src/sim/clock/index.js";
import { ActivityHistoryTracker } from "../../src/sim/history/index.js";
import type { CitizenState } from "../../src/inspect/types.js";
import {
  buildInspectionPanel,
  createInspectionSource,
  type InspectionContext,
  type InspectionSubject,
  type PanelRow,
} from "../../src/ui/inspection/index.js";

const CONTEXT: InspectionContext = {
  tick: makeTickId(12),
  tickRate: makeTickRate(10),
  clockState: "running",
  hourOfDay: 14.5,
};

function sectionOf(
  subject: InspectionSubject,
  heading: string
): { rows: PanelRow[]; emptyNote?: string } {
  const model = buildInspectionPanel(subject, CONTEXT);
  const section = model.sections.find(
    (candidate) => candidate.heading === heading
  );
  if (section === undefined) {
    throw new Error(`panel has no "${heading}" section`);
  }
  return section;
}

describe("inspection source over a live world", () => {
  // A small seeded city: enough entities to exercise the mappings cheaply.
  const world = createScaleCityWorld({ seed: 7, population: 3 });
  const history = new ActivityHistoryTracker();
  const source = createInspectionSource({
    citizens: world.citizens,
    buildings: world.buildings,
    history,
    context: () => CONTEXT,
  });

  it("maps a citizen's identity, needs, location, and home/work refs", () => {
    const citizen = world.citizens[0];
    expect(citizen).toBeDefined();
    if (citizen === undefined) return;

    const state = source.getCitizenState(citizen.id);
    expect(state).not.toBeNull();
    if (state === null) return;

    expect(state.id).toBe(citizen.id);
    expect(state.name).toBe(citizen.name);
    expect(state.needs).toEqual(citizen.needs);
    expect(state.currentActivity).toBe(citizen.currentActivity);
    expect(state.position).toEqual(citizen.position);
    expect(state.homeBuildingId).toBe(citizen.homeBuildingId);
    expect(state.workBuildingId).toBe(citizen.workBuildingId);
    expect(state.money).toEqual(citizen.money);

    // Every spawned resident is homed in a residential building.
    const home = world.buildings.find((b) => b.id === state.homeBuildingId);
    expect(home?.type).toBe("house");
  });

  it("maps a building's type, capacity, and occupants", () => {
    const citizen = world.citizens[0];
    const homeId = citizen?.homeBuildingId ?? null;
    expect(homeId).not.toBeNull();
    if (homeId === null) return;

    const state = source.getBuildingState(homeId);
    expect(state).not.toBeNull();
    if (state === null) return;

    const building = world.buildings.find((b) => b.id === homeId);
    expect(building).toBeDefined();
    expect(state?.id).toBe(homeId);
    expect(state?.type).toBe("house");
    expect(state?.capacity).toBe(building?.capacity);
    expect(state?.occupants).toEqual([...(building?.occupants ?? [])]);
    expect(state?.position).toEqual(building?.position);
    // No subsystem on this page tracks inventory or schedules, and the
    // source must not invent entries for them.
    expect(state?.inventory).toEqual([]);
    expect(state?.schedule).toEqual([]);
  });

  it("returns null for unknown ids", () => {
    expect(source.getCitizenState("citizen-nope")).toBeNull();
    expect(source.getBuildingState("building-nope")).toBeNull();
  });

  it("resolves a citizen's walk destination through a wired intent reader", () => {
    const citizen = world.citizens[0];
    expect(citizen).toBeDefined();
    if (citizen === undefined) return;
    const homeId = citizen.homeBuildingId;
    expect(homeId).not.toBeNull();
    if (homeId === null) return;

    const wired = createInspectionSource({
      citizens: world.citizens,
      buildings: world.buildings,
      history,
      context: () => CONTEXT,
      intentOf: (id) =>
        id === citizen.id
          ? { state: "walking", kind: "home", destinationBuildingId: homeId }
          : { state: "idle", kind: null, destinationBuildingId: null },
    });
    const intent = wired.getCitizenIntent(citizen.id);
    expect(intent?.state).toBe("walking");
    expect(intent?.kind).toBe("home");
    // The label comes from the mapped building entity, not a raw id.
    expect(intent?.destinationLabel).toBe("House");
    expect(wired.getCitizenIntent("citizen-nope")).toBeNull();

    // An unmapped destination falls back to the bare id rather than vanishing.
    const fallback = createInspectionSource({
      citizens: world.citizens,
      buildings: [],
      history,
      context: () => CONTEXT,
      intentOf: () => ({
        state: "walking",
        kind: "errand",
        destinationBuildingId: "ghost-building",
      }),
    });
    expect(fallback.getCitizenIntent(citizen.id)?.destinationLabel).toBe(
      "ghost-building"
    );

    // Without an intent reader wired, no intent is reported — never invented.
    expect(source.getCitizenIntent(citizen.id)).toBeNull();
  });

  it("reads citizen history newest-first through the tracker", () => {
    history.record("citizen-0", "work", 10, "office-building-1-1-0");
    history.record("citizen-0", "eat", 20, null);

    const records = source.getCitizenHistory("citizen-0");
    expect(records.map((record) => record.activityId)).toEqual(["eat", "work"]);
    expect(records[0]?.time).toBe(20);
    expect(records[1]?.buildingId).toBe("office-building-1-1-0");

    const historySection = sectionOf(
      {
        kind: "citizen",
        state: {
          id: "citizen-0",
          name: "Test",
          needs: {},
          currentActivity: null,
          position: { x: 0, y: 0, z: 0 },
          homeBuildingId: null,
          workBuildingId: null,
          money: { amount: 0, currency: "USD" },
        },
        history: records,
      },
      "History"
    );
    expect(historySection.rows).toHaveLength(2);
    expect(historySection.rows[0]?.value).toContain("eat");
    expect(historySection.rows[1]?.value).toContain("work");
    expect(historySection.rows[1]?.value).toContain("office-building-1-1-0");
  });
});

describe("inspection panel model", () => {
  function citizenState(overrides: Partial<CitizenState> = {}): CitizenState {
    return {
      id: "citizen-1",
      name: "Alice",
      needs: { hunger: 0, thirst: 0, energy: 0 },
      currentActivity: null,
      position: { x: 1, y: 0, z: 2 },
      homeBuildingId: "building-0-0-0",
      workBuildingId: null,
      money: { amount: 25, currency: "USD" },
      ...overrides,
    };
  }

  it("shows who, where, what, why, needs, and history for a citizen", () => {
    const subject: InspectionSubject = {
      kind: "citizen",
      state: citizenState(),
      history: [],
    };
    const model = buildInspectionPanel(subject, CONTEXT);

    expect(model.title).toBe("Alice");
    expect(model.subtitle).toContain("Citizen");
    expect(model.subtitle).toContain("14:30");
    const headings = model.sections.map((section) => section.heading);
    expect(headings).toEqual([
      "Who",
      "Where",
      "What",
      "Why",
      "Needs",
      "History",
    ]);

    expect(sectionOf(subject, "Who").rows).toContainEqual({
      label: "Name",
      value: "Alice",
    });
    expect(sectionOf(subject, "Where").rows).toContainEqual({
      label: "Home",
      value: "building-0-0-0",
    });
    expect(sectionOf(subject, "What").rows).toContainEqual({
      label: "Activity",
      value: "Idle",
    });
    // All needs satisfied: the reason says so rather than inventing one.
    expect(sectionOf(subject, "Why").rows[0]?.value).toBe(
      "All needs satisfied"
    );
    expect(sectionOf(subject, "Needs").rows).toContainEqual({
      label: "Hunger",
      value: "0%",
      fill: 0,
    });
  });

  it("lists all seven needs as bars in the canonical order", () => {
    const subject: InspectionSubject = {
      kind: "citizen",
      state: citizenState({
        needs: {
          hunger: 0.4,
          thirst: 0.65,
          energy: 0.1,
          hygiene: 0.2,
          comfort: 0.05,
          social: 0.3,
          leisure: 0,
        },
      }),
      history: [],
    };
    const rows = sectionOf(subject, "Needs").rows;
    expect(rows.map((row) => row.label)).toEqual([
      "Hunger",
      "Thirst",
      "Energy",
      "Hygiene",
      "Comfort",
      "Social",
      "Leisure",
    ]);
    expect(rows.map((row) => row.value)).toEqual([
      "40%",
      "65%",
      "10%",
      "20%",
      "5%",
      "30%",
      "0%",
    ]);
    // Every row carries its bar fill so the panel can render live bars.
    expect(rows.map((row) => row.fill)).toEqual([
      0.4, 0.65, 0.1, 0.2, 0.05, 0.3, 0,
    ]);
  });

  it("shows the heading while walking and folds it into the reason", () => {
    const subject: InspectionSubject = {
      kind: "citizen",
      state: citizenState({
        needs: { hunger: 0.4, thirst: 0.65, energy: 0.1 },
      }),
      history: [],
      intent: {
        state: "walking",
        kind: "errand",
        destinationBuildingId: "building-9-1-0",
        destinationLabel: "Grocery",
      },
    };
    expect(sectionOf(subject, "What").rows).toContainEqual({
      label: "Heading",
      value: "Grocery",
    });
    expect(sectionOf(subject, "Why").rows[0]?.value).toBe(
      '"thirst" is the most pressing need (65%); heading to Grocery'
    );
  });

  it("states an explicit empty note when history has no records", () => {
    const section = sectionOf(
      { kind: "citizen", state: citizenState(), history: [] },
      "History"
    );
    expect(section.rows).toEqual([]);
    expect(section.emptyNote).toBe("No recent activity recorded.");
  });

  it("derives the reason from the pressing need when one is unmet", () => {
    const subject: InspectionSubject = {
      kind: "citizen",
      state: citizenState({
        needs: { hunger: 0.2, thirst: 0.65, energy: 0.1 },
      }),
      history: [],
    };
    expect(sectionOf(subject, "Why").rows[0]?.value).toBe(
      '"thirst" is the most pressing need (65%)'
    );
  });

  it("reports the pursued activity as the citizen's reason", () => {
    const subject: InspectionSubject = {
      kind: "citizen",
      state: citizenState({ currentActivity: "work" }),
      history: [],
    };
    expect(sectionOf(subject, "What").rows[0]?.value).toBe("work");
    expect(sectionOf(subject, "Why").rows[0]?.value).toBe('Pursuing "work"');
  });

  it("shows identity, occupancy, and location for a building", () => {
    const subject: InspectionSubject = {
      kind: "building",
      state: {
        id: "building-2-3-1",
        type: "grocery",
        position: { x: 10, y: 0, z: -4 },
        capacity: 30,
        occupants: ["citizen-1", "citizen-2"],
        inventory: [],
        schedule: [],
      },
    };
    const model = buildInspectionPanel(subject, CONTEXT);
    expect(model.title).toBe("Grocery");
    expect(model.subtitle).toContain("Building");

    expect(sectionOf(subject, "Who").rows).toContainEqual({
      label: "Occupancy",
      value: "2 of 30",
    });
    expect(sectionOf(subject, "What").rows).toContainEqual({
      label: "Inside",
      value: "citizen-1, citizen-2",
    });
    expect(sectionOf(subject, "Where").rows).toContainEqual({
      label: "Position",
      value: "(10.0, 0.0, -4.0)",
    });
  });
});
