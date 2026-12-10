import { describe, it, expect } from "vitest";
import {
  decideActivity,
  ACTIVITY_CATALOG,
  getActivity,
  type DecisionContext,
} from "../../src/sim/decision/index.js";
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

const CANDIDATES = [
  { id: "home", type: "residential" },
  { id: "restaurant", type: "commercial" },
  { id: "park", type: "civic" },
];

function makeContext(
  overrides: Partial<DecisionContext> = {}
): DecisionContext {
  return {
    needs: { ...ZERO_NEEDS },
    personality: null,
    homeBuildingId: "home",
    workBuildingId: null,
    money: 100,
    candidates: CANDIDATES,
    seed: 1,
    decisionIndex: 0,
    ...overrides,
  };
}

function scheduleFor(seed: number, decisions: number): string[] {
  const sequence: string[] = [];
  for (let i = 0; i < decisions; i++) {
    sequence.push(
      decideActivity(makeContext({ seed, decisionIndex: i })).activityId
    );
  }
  return sequence;
}

describe("decision: needs drive the choice", () => {
  it("an urgent hunger selects eat, and the reason names the driving need", () => {
    const decision = decideActivity(
      makeContext({ needs: { ...ZERO_NEEDS, hunger: 0.8 } })
    );

    expect(decision.activityId).toBe("eat");
    const explanation = decision.reasons.join(" ");
    expect(explanation).toContain("hunger");
    expect(explanation).toContain("eat a meal");
  });

  it("an urgent energy need selects a home-hosted activity", () => {
    const decision = decideActivity(
      makeContext({ needs: { ...ZERO_NEEDS, energy: 0.9 } })
    );

    expect(["sleep", "rest"]).toContain(decision.activityId);
    const destination = CANDIDATES.find(
      (b) => b.id === decision.destinationBuildingId
    );
    expect(destination?.type).toBe("residential");
  });

  it("the chosen destination is a candidate able to host the activity", () => {
    const contexts = [
      makeContext({ needs: { ...ZERO_NEEDS, hunger: 0.9 } }),
      makeContext({ needs: { ...ZERO_NEEDS, social: 0.9 } }),
      makeContext({ needs: { ...ZERO_NEEDS, leisure: 0.9 } }),
      makeContext({ needs: { ...ZERO_NEEDS, thirst: 0.7, hunger: 0.6 } }),
    ];

    for (const ctx of contexts) {
      const decision = decideActivity(ctx);
      const activity = getActivity(decision.activityId);
      const destination = ctx.candidates.find(
        (b) => b.id === decision.destinationBuildingId
      );
      expect(
        destination,
        `destination for ${decision.activityId}`
      ).toBeDefined();
      expect(activity.hostBuildingTypes).toContain(destination!.type);
    }
  });

  it("scores every catalog activity, ranked highest first, for inspection", () => {
    const decision = decideActivity(makeContext());

    expect(decision.scores).toHaveLength(ACTIVITY_CATALOG.length);
    const totals = decision.scores.map((s) => s.total);
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
  });
});

describe("decision: personality biases the choice", () => {
  it("a sociable citizen chooses socialize where the need alone is only marginal", () => {
    const needs = { ...ZERO_NEEDS, social: 0.5, leisure: 0.5 };

    const sociable = decideActivity(
      makeContext({
        needs,
        personality: { sociability: 1, industriousness: 0, adventurousness: 0 },
      })
    );

    // socialize and leisure tie on need score; only the bias separates them.
    expect(sociable.activityId).toBe("socialize");
    const socialScore = sociable.scores.find(
      (s) => s.activityId === "socialize"
    )!;
    const leisureScore = sociable.scores.find(
      (s) => s.activityId === "leisure"
    )!;
    expect(socialScore.needScore).toBeCloseTo(leisureScore.needScore);
    expect(socialScore.personalityScore).toBeGreaterThan(
      leisureScore.personalityScore
    );
  });

  it("personality bias flips an equal-needs choice toward the favored activity", () => {
    const needs = { ...ZERO_NEEDS };
    const base = { needs, workBuildingId: "restaurant", seed: 4 };

    const unbiased = decideActivity(
      makeContext({ ...base, personality: null })
    );
    const industrious = decideActivity(
      makeContext({
        ...base,
        personality: { sociability: 0, industriousness: 1, adventurousness: 0 },
      })
    );

    // With equal needs, only the bias can separate the citizens: the
    // industrious one deterministically chooses work; the unbiased one is
    // left to jitter alone.
    expect(industrious.activityId).toBe("work");
    expect(industrious.destinationBuildingId).toBe("restaurant");

    const biasedScore = industrious.scores.find(
      (s) => s.activityId === "work"
    )!;
    const unbiasedScore = unbiased.scores.find((s) => s.activityId === "work")!;
    expect(biasedScore.personalityScore).toBeCloseTo(0.6);
    expect(unbiasedScore.personalityScore).toBe(0);
    expect(biasedScore.total).toBeGreaterThan(unbiasedScore.total);
  });
});

describe("decision: eligibility and failure paths", () => {
  it("marks paid activities ineligible when the citizen cannot afford them", () => {
    const decision = decideActivity(
      makeContext({ money: 0, needs: { ...ZERO_NEEDS, hunger: 0.9 } })
    );

    const eat = decision.scores.find((s) => s.activityId === "eat")!;
    expect(eat.eligible).toBe(false);
    expect(eat.ineligibleReason).toContain("cannot afford");
  });

  it("marks work ineligible when no workplace is assigned", () => {
    const decision = decideActivity(
      makeContext({
        needs: { ...ZERO_NEEDS },
        personality: { sociability: 0, industriousness: 1, adventurousness: 0 },
        workBuildingId: null,
      })
    );

    const work = decision.scores.find((s) => s.activityId === "work")!;
    expect(work.eligible).toBe(false);
    expect(work.ineligibleReason).toContain("no workplace");
  });

  it("reports a null destination with an explicit reason when nothing can be hosted", () => {
    const decision = decideActivity(
      makeContext({ candidates: [], needs: { ...ZERO_NEEDS, hunger: 0.9 } })
    );

    expect(decision.destinationBuildingId).toBeNull();
    expect(decision.reasons.join(" ")).toContain("No candidate building");
  });
});

describe("decision: determinism and population variety", () => {
  it("is deterministic: identical contexts produce identical decisions", () => {
    const ctx = makeContext({
      needs: { ...ZERO_NEEDS, hunger: 0.6, social: 0.4 },
      seed: 7,
      decisionIndex: 3,
    });

    expect(decideActivity(ctx)).toEqual(decideActivity(ctx));
  });

  it("identical needs across different citizen seeds yield distinct schedules", () => {
    const a = scheduleFor(1, 20);
    const b = scheduleFor(2, 20);

    expect(a).not.toEqual(b);
    // Each citizen also varies across their own decision stream: needs are
    // identical, so only the seeded jitter can spread the schedule out.
    expect(new Set(a).size).toBeGreaterThan(1);
  });

  it("a strongly dominant need still wins across seeds (jitter cannot invert it)", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const decision = decideActivity(
        makeContext({
          seed,
          needs: { ...ZERO_NEEDS, hunger: 1, energy: 0.05 },
        })
      );
      expect(decision.activityId).toBe("eat");
    }
  });
});

describe("decision: relationships drive socializing and visiting", () => {
  const FRIENDS = [
    { id: "bob", homeBuildingId: "home" },
    { id: "carol", homeBuildingId: "home" },
  ];

  it("friends add a capped bond bonus to socializing, visible in the score", () => {
    const needs = { ...ZERO_NEEDS, social: 0.5 };

    const withoutFriends = decideActivity(makeContext({ needs }));
    const withFriends = decideActivity(
      makeContext({ needs, friends: FRIENDS })
    );

    const socialWithout = withoutFriends.scores.find(
      (s) => s.activityId === "socialize"
    )!;
    const socialWith = withFriends.scores.find(
      (s) => s.activityId === "socialize"
    )!;

    expect(socialWithout.bondScore).toBe(0);
    expect(socialWith.bondScore).toBeGreaterThan(0);
    // The bond component is exactly what separates the two totals.
    expect(socialWith.total - socialWithout.total).toBeCloseTo(
      socialWith.bondScore
    );
    expect(withFriends.reasons.join(" ")).toContain("bob");
  });

  it("visits a friend at the friend's home when a friend's home is a candidate", () => {
    const decision = decideActivity(
      makeContext({
        needs: { ...ZERO_NEEDS, social: 0.9 },
        candidates: [{ id: "home", type: "residential" }],
        friends: [{ id: "bob", homeBuildingId: "home" }],
      })
    );

    expect(decision.activityId).toBe("visit-friend");
    expect(decision.destinationBuildingId).toBe("home");
    expect(decision.reasons.join(" ")).toContain("bob");
  });

  it("marks visit-friend ineligible with a readable reason when there are no friends", () => {
    const decision = decideActivity(
      makeContext({ needs: { ...ZERO_NEEDS, social: 0.9 } })
    );

    const visit = decision.scores.find((s) => s.activityId === "visit-friend")!;
    expect(visit.eligible).toBe(false);
    expect(visit.ineligibleReason).toContain("no friend to visit");
  });

  it("marks visit-friend ineligible when no friend's home is among the candidates", () => {
    const decision = decideActivity(
      makeContext({
        needs: { ...ZERO_NEEDS, social: 0.9 },
        friends: [{ id: "bob", homeBuildingId: "somewhere-else" }],
      })
    );

    const visit = decision.scores.find((s) => s.activityId === "visit-friend")!;
    expect(visit.eligible).toBe(false);
    expect(visit.ineligibleReason).toContain("no friend to visit");
  });

  it("decisions with friends stay deterministic", () => {
    const ctx = makeContext({
      needs: { ...ZERO_NEEDS, social: 0.6 },
      friends: FRIENDS,
      seed: 11,
      decisionIndex: 2,
    });

    expect(decideActivity(ctx)).toEqual(decideActivity(ctx));
  });
});

describe("decision: job-seeking needs unemployment and an open vacancy", () => {
  const INDUSTRIOUS = {
    sociability: 0,
    industriousness: 1,
    adventurousness: 0,
  };

  it("an unemployed citizen with an open vacancy chooses job-seek at the vacancy-holding candidate", () => {
    const decision = decideActivity(
      makeContext({
        needs: { ...ZERO_NEEDS },
        personality: INDUSTRIOUS,
        workBuildingId: null,
        openVacancies: ["restaurant"],
      })
    );

    expect(decision.activityId).toBe("job-seek");
    // The only candidate holding an open vacancy.
    expect(decision.destinationBuildingId).toBe("restaurant");
    expect(decision.reasons.join(" ")).toContain("open vacancy");
  });

  it("marks job-seek ineligible for an employed citizen with a readable reason", () => {
    const decision = decideActivity(
      makeContext({
        needs: { ...ZERO_NEEDS },
        personality: INDUSTRIOUS,
        workBuildingId: "restaurant",
        openVacancies: ["restaurant"],
      })
    );

    const seek = decision.scores.find((s) => s.activityId === "job-seek")!;
    expect(seek.eligible).toBe(false);
    expect(seek.ineligibleReason).toContain("already employed");
    expect(decision.activityId).not.toBe("job-seek");
  });

  it("marks job-seek ineligible without open vacancies, leaving prior behaviour intact", () => {
    const decision = decideActivity(
      makeContext({
        needs: { ...ZERO_NEEDS },
        personality: INDUSTRIOUS,
        workBuildingId: null,
      })
    );

    const seek = decision.scores.find((s) => s.activityId === "job-seek")!;
    expect(seek.eligible).toBe(false);
    expect(seek.ineligibleReason).toContain("no open vacancy");
    expect(decision.activityId).not.toBe("job-seek");
  });

  it("marks job-seek ineligible when the vacancy is not at a candidate that can host it", () => {
    const decision = decideActivity(
      makeContext({
        needs: { ...ZERO_NEEDS },
        personality: INDUSTRIOUS,
        workBuildingId: null,
        // A civic building holds the vacancy, but job-seek is hosted by
        // commercial buildings only.
        openVacancies: ["park"],
      })
    );

    const seek = decision.scores.find((s) => s.activityId === "job-seek")!;
    expect(seek.eligible).toBe(false);
    expect(seek.ineligibleReason).toContain("no open vacancy");
  });

  it("job-seek decisions stay deterministic", () => {
    const ctx = makeContext({
      needs: { ...ZERO_NEEDS },
      personality: INDUSTRIOUS,
      openVacancies: ["restaurant"],
      seed: 7,
      decisionIndex: 3,
    });

    expect(decideActivity(ctx)).toEqual(decideActivity(ctx));
  });
});

describe("decision: district hours close venues", () => {
  it("a sociable citizen skips socializing when every hosting venue's district is shut, and the reason says so", () => {
    const needs = { ...ZERO_NEEDS, social: 0.9 };

    const shut = decideActivity(
      makeContext({
        needs,
        // The commercial and civic candidates are both closed by their
        // districts' hours; the residential home cannot host socializing.
        closedBuildingIds: ["restaurant", "park"],
      })
    );

    const socialize = shut.scores.find((s) => s.activityId === "socialize")!;
    expect(socialize.eligible).toBe(false);
    expect(socialize.ineligibleReason).toContain("closed");
    expect(shut.activityId).not.toBe("socialize");
    expect(shut.destinationBuildingId).not.toBe("restaurant");
    expect(shut.destinationBuildingId).not.toBe("park");
  });

  it("the same citizen socializes once the districts reopen", () => {
    const needs = { ...ZERO_NEEDS, social: 0.9 };

    const open = decideActivity(makeContext({ needs }));

    expect(open.activityId).toBe("socialize");
    expect(["restaurant", "park"]).toContain(open.destinationBuildingId);
  });

  it("absent closedBuildingIds keeps today's behaviour exactly", () => {
    const withEmpty = decideActivity(
      makeContext({
        needs: { ...ZERO_NEEDS, hunger: 0.9 },
        closedBuildingIds: [],
      })
    );
    const without = decideActivity(
      makeContext({ needs: { ...ZERO_NEEDS, hunger: 0.9 } })
    );

    expect(withEmpty).toEqual(without);
  });
});
