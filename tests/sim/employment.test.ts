import { describe, it, expect } from "vitest";
import type { Citizen } from "../../src/core/types/index.js";
import { EmploymentTracker } from "../../src/sim/economy/employment/index.js";

/** Builds a citizen entity directly, so the test controls every field. */
function makeCitizen(
  id: string,
  workBuildingId: string | null = null
): Citizen {
  return {
    id,
    name: "Test Citizen",
    position: { x: 0, y: 0, z: 0 },
    needs: {},
    money: { amount: 0, currency: "USD" },
    currentActivity: null,
    homeBuildingId: "home",
    workBuildingId,
  };
}

describe("employment: vacancies are posted and tracked", () => {
  it("a posted vacancy is open at the business, in posting order", () => {
    const tracker = new EmploymentTracker();
    expect(tracker.openVacancy("office-a", "office-a-job-0")).toBe(true);
    expect(tracker.openVacancy("office-a", "office-a-job-1")).toBe(true);
    expect(tracker.openVacancy("office-b", "office-b-job-0")).toBe(true);

    expect(tracker.listBusinessIds()).toEqual(["office-a", "office-b"]);
    expect(tracker.vacancyStateOf("office-a")).toEqual({
      businessId: "office-a",
      openPositions: ["office-a-job-0", "office-a-job-1"],
      filledPositions: [],
    });
  });

  it("an unknown business has no vacancy state", () => {
    const tracker = new EmploymentTracker();
    expect(tracker.vacancyStateOf("office-a")).toBeNull();
  });

  it("refuses invalid and duplicate postings without changing state", () => {
    const tracker = new EmploymentTracker();
    expect(tracker.openVacancy("", "office-a-job-0")).toBe(false);
    expect(tracker.openVacancy("office-a", "")).toBe(false);
    expect(tracker.listBusinessIds()).toEqual([]);

    expect(tracker.openVacancy("office-a", "office-a-job-0")).toBe(true);
    // The same position posted twice never opens a second vacancy.
    expect(tracker.openVacancy("office-a", "office-a-job-0")).toBe(false);
    expect(tracker.vacancyStateOf("office-a")?.openPositions).toEqual([
      "office-a-job-0",
    ]);
  });
});

describe("employment: unemployed citizens seek and fill jobs", () => {
  it("a seek fills the oldest open vacancy and employs the citizen", () => {
    const tracker = new EmploymentTracker();
    tracker.openVacancy("office-a", "office-a-job-0");
    tracker.openVacancy("office-a", "office-a-job-1");
    tracker.openVacancy("office-b", "office-b-job-0");

    const citizen = makeCitizen("citizen-1");
    const report = tracker.seekJob(citizen);

    expect(report).toEqual({
      filled: true,
      businessId: "office-a",
      positionId: "office-a-job-0",
      reason: null,
    });
    // The filled position left the open list and is held by the citizen.
    expect(tracker.vacancyStateOf("office-a")).toEqual({
      businessId: "office-a",
      openPositions: ["office-a-job-1"],
      filledPositions: [
        { positionId: "office-a-job-0", citizenId: "citizen-1" },
      ],
    });
    // The employment record and the workplace assignment are observable.
    expect(tracker.employmentOf("citizen-1")).toEqual({
      citizenId: "citizen-1",
      businessId: "office-a",
      positionId: "office-a-job-0",
    });
    expect(citizen.workBuildingId).toBe("office-a");
    expect(tracker.listEmployedCitizenIds()).toEqual(["citizen-1"]);
  });

  it("fills oldest-first across businesses in posting order", () => {
    const tracker = new EmploymentTracker();
    tracker.openVacancy("office-a", "office-a-job-0");
    tracker.openVacancy("office-b", "office-b-job-0");

    expect(tracker.seekJob(makeCitizen("citizen-1")).businessId).toBe(
      "office-a"
    );
    expect(tracker.seekJob(makeCitizen("citizen-2")).businessId).toBe(
      "office-b"
    );
    // Both businesses are now full of filled positions.
    expect(tracker.vacancyStateOf("office-a")?.openPositions).toEqual([]);
    expect(tracker.vacancyStateOf("office-b")?.openPositions).toEqual([]);
  });

  it("a vacancy is filled exactly once", () => {
    const tracker = new EmploymentTracker();
    tracker.openVacancy("office-a", "office-a-job-0");

    expect(tracker.seekJob(makeCitizen("citizen-1")).filled).toBe(true);
    // The position is gone from the open list: a later seek finds nothing.
    const second = tracker.seekJob(makeCitizen("citizen-2"));
    expect(second.filled).toBe(false);
    expect(second.businessId).toBeNull();
    expect(tracker.vacancyStateOf("office-a")?.filledPositions).toEqual([
      { positionId: "office-a-job-0", citizenId: "citizen-1" },
    ]);
    expect(tracker.listEmployedCitizenIds()).toEqual(["citizen-1"]);
  });
});

describe("employment: failure paths report the reason and change nothing", () => {
  it("an employed citizen is refused with the visible reason", () => {
    const tracker = new EmploymentTracker();
    tracker.openVacancy("office-a", "office-a-job-0");

    // A citizen carrying a workplace is unemployed nowhere: the seek is
    // refused even though a vacancy is open.
    const employed = makeCitizen("citizen-1", "office-a");
    const report = tracker.seekJob(employed);

    expect(report.filled).toBe(false);
    expect(report.reason).toBe("already employed");
    expect(report.businessId).toBeNull();
    expect(tracker.vacancyStateOf("office-a")?.openPositions).toEqual([
      "office-a-job-0",
    ]);
    expect(tracker.employmentOf("citizen-1")).toBeNull();
  });

  it("a citizen who already holds a job is refused with the visible reason", () => {
    const tracker = new EmploymentTracker();
    tracker.openVacancy("office-a", "office-a-job-0");
    tracker.openVacancy("office-a", "office-a-job-1");

    const citizen = makeCitizen("citizen-1");
    expect(tracker.seekJob(citizen).filled).toBe(true);

    const report = tracker.seekJob(citizen);
    expect(report.filled).toBe(false);
    expect(report.reason).toBe("already employed");
    // The second position stays open for someone else.
    expect(tracker.vacancyStateOf("office-a")?.openPositions).toEqual([
      "office-a-job-1",
    ]);
  });

  it("seeking with no open vacancy is refused with the visible reason", () => {
    const tracker = new EmploymentTracker();
    const citizen = makeCitizen("citizen-1");

    const noBusiness = tracker.seekJob(citizen);
    expect(noBusiness.filled).toBe(false);
    expect(noBusiness.reason).toBe("no open vacancies");
    expect(citizen.workBuildingId).toBeNull();

    tracker.openVacancy("office-a", "office-a-job-0");
    tracker.seekJob(makeCitizen("citizen-2"));
    // Every vacancy is filled: a third seek changes nothing.
    const noneLeft = tracker.seekJob(citizen);
    expect(noneLeft.filled).toBe(false);
    expect(noneLeft.reason).toBe("no open vacancies");
    expect(citizen.workBuildingId).toBeNull();
    expect(tracker.listEmployedCitizenIds()).toEqual(["citizen-2"]);
  });
});

describe("employment: snapshots are copies", () => {
  it("reading a snapshot never changes the tracked state", () => {
    const tracker = new EmploymentTracker();
    tracker.openVacancy("office-a", "office-a-job-0");

    const before = tracker.vacancyStateOf("office-a")!;
    // Mutating the snapshot through a loose cast must not touch the ledger.
    (before as { openPositions: string[] }).openPositions.push("hacked");
    expect(tracker.vacancyStateOf("office-a")?.openPositions).toEqual([
      "office-a-job-0",
    ]);

    tracker.seekJob(makeCitizen("citizen-1"));
    const record = tracker.employmentOf("citizen-1")!;
    record.businessId = "elsewhere";
    expect(tracker.employmentOf("citizen-1")?.businessId).toBe("office-a");
  });

  it("later fills never change an earlier snapshot", () => {
    const tracker = new EmploymentTracker();
    tracker.openVacancy("office-a", "office-a-job-0");
    tracker.openVacancy("office-a", "office-a-job-1");

    const snapshot = tracker.vacancyStateOf("office-a")!;
    tracker.seekJob(makeCitizen("citizen-1"));

    expect(snapshot.openPositions).toEqual([
      "office-a-job-0",
      "office-a-job-1",
    ]);
    expect(snapshot.filledPositions).toEqual([]);
  });
});
