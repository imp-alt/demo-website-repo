import { ACTIVITY_CATALOG } from "./catalog.js";
import type { CitizenPersonality } from "../citizen-types.js";
import type { NeedKey } from "../needs/types.js";
import type {
  ActivityDefinition,
  ActivityScore,
  CandidateBuilding,
  Decision,
  DecisionContext,
} from "./types.js";

/**
 * Upper bound of the seeded jitter added to every activity score.
 *
 * The jitter is what keeps two citizens with identical needs from
 * producing identical schedules: it is derived deterministically from
 * (citizen seed, decision index, activity id), so the same inputs always
 * yield the same choice, but different citizens diverge whenever their
 * score gaps are smaller than the jitter spread. The bound is kept well
 * below a single strongly-urgent need's score so genuine need dominance
 * still wins.
 */
const JITTER_MAX = 0.25;

/**
 * FNV-1a-style 32-bit hash over the string form of the jitter inputs.
 * Deterministic across runs and platforms (no Math.random, no Date).
 */
function hashInputs(
  seed: number,
  decisionIndex: number,
  label: string
): number {
  const text = `${seed}:${decisionIndex}:${label}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32 PRNG: small, fast, and fully determined by its seed. */
function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic per-citizen, per-decision, per-activity jitter in [0, JITTER_MAX). */
function jitterFor(ctx: DecisionContext, activityId: string): number {
  const rand = mulberry32(hashInputs(ctx.seed, ctx.decisionIndex, activityId));
  return rand() * JITTER_MAX;
}

function hostsActivity(
  building: CandidateBuilding,
  activity: ActivityDefinition
): boolean {
  return activity.hostBuildingTypes.includes(building.type);
}

function eligibleCandidates(
  ctx: DecisionContext,
  activity: ActivityDefinition
): readonly CandidateBuilding[] {
  return ctx.candidates.filter((building) => hostsActivity(building, activity));
}

/**
 * Score one activity against the context: need urgency × relief, plus
 * personality bias, plus seeded jitter, with an eligibility verdict.
 */
function scoreActivity(
  activity: ActivityDefinition,
  ctx: DecisionContext
): ActivityScore {
  let needScore = 0;
  for (const [need, relief] of Object.entries(activity.relieves)) {
    needScore += (relief ?? 0) * (ctx.needs[need as NeedKey] ?? 0);
  }

  let personalityScore = 0;
  if (ctx.personality) {
    for (const [trait, bias] of Object.entries(activity.personalityBias)) {
      personalityScore +=
        (bias ?? 0) * (ctx.personality[trait as keyof CitizenPersonality] ?? 0);
    }
  }

  const jitter = jitterFor(ctx, activity.id);

  let ineligibleReason: string | null = null;
  if (activity.cost > ctx.money) {
    ineligibleReason = `cannot afford: costs ${activity.cost}, has ${ctx.money}`;
  } else if (activity.requiresWorkplace && ctx.workBuildingId === null) {
    ineligibleReason = "no workplace assigned";
  } else if (eligibleCandidates(ctx, activity).length === 0) {
    ineligibleReason = `no candidate building can host it (${activity.hostBuildingTypes.join(", ")})`;
  }

  return {
    activityId: activity.id,
    eligible: ineligibleReason === null,
    ineligibleReason,
    needScore,
    personalityScore,
    jitter,
    total: needScore + personalityScore + jitter,
  };
}

/** Rank scores highest-total first; ties broken by activity id for determinism. */
function rankScores(scores: readonly ActivityScore[]): ActivityScore[] {
  return [...scores].sort(
    (a, b) => b.total - a.total || a.activityId.localeCompare(b.activityId)
  );
}

/**
 * Pick a destination deterministically among candidates that can host the
 * activity. Seeded by the same (seed, decisionIndex, activity) triple as
 * the score jitter, so the whole decision is reproducible and varies per
 * citizen. Returns null when no candidate can host it.
 */
function chooseDestination(
  ctx: DecisionContext,
  activity: ActivityDefinition
): string | null {
  const candidates = eligibleCandidates(ctx, activity);
  if (candidates.length === 0) {
    return null;
  }
  const rand = mulberry32(
    hashInputs(ctx.seed, ctx.decisionIndex, `${activity.id}:destination`)
  );
  const index = Math.floor(rand() * candidates.length);
  return candidates[Math.min(index, candidates.length - 1)].id;
}

/** Human-readable reasons explaining the strongest need driving the choice. */
function needReasons(
  activity: ActivityDefinition,
  ctx: DecisionContext
): string[] {
  let bestNeed: NeedKey | null = null;
  let bestContribution = 0;
  for (const [need, relief] of Object.entries(activity.relieves)) {
    const contribution = (relief ?? 0) * (ctx.needs[need as NeedKey] ?? 0);
    if (contribution > bestContribution) {
      bestContribution = contribution;
      bestNeed = need as NeedKey;
    }
  }
  if (bestNeed === null || bestContribution <= 0) {
    return [
      `No pressing need for "${activity.label}"; personality and per-citizen variety decide.`,
    ];
  }
  return [
    `${bestNeed} is urgent (${ctx.needs[bestNeed].toFixed(2)}); "${activity.label}" relieves it (+${bestContribution.toFixed(2)}).`,
  ];
}

/** Human-readable reasons for the personality contribution, when any. */
function personalityReasons(
  activity: ActivityDefinition,
  ctx: DecisionContext
): string[] {
  if (!ctx.personality) {
    return [];
  }
  const reasons: string[] = [];
  for (const [trait, bias] of Object.entries(activity.personalityBias)) {
    const value = ctx.personality[trait as keyof CitizenPersonality] ?? 0;
    if (value > 0 && (bias ?? 0) > 0) {
      reasons.push(
        `${trait} ${value.toFixed(2)} favors "${activity.label}" (+${(value * (bias ?? 0)).toFixed(2)}).`
      );
    }
  }
  return reasons;
}

/**
 * Decide the citizen's next activity and destination.
 *
 * Pure and deterministic: the same DecisionContext always produces the
 * same Decision, and nothing here mutates the citizen or the context.
 * The winning activity is the highest-scoring eligible one; when no
 * activity is eligible (no money, no workplace, no candidate venues), the
 * highest-scoring activity is still reported with a null destination and
 * an explicit reason, so the decision stays inspectable instead of
 * throwing.
 */
export function decideActivity(ctx: DecisionContext): Decision {
  const scores = rankScores(
    ACTIVITY_CATALOG.map((activity) => scoreActivity(activity, ctx))
  );

  const eligible = scores.filter((score) => score.eligible);
  const chosenScore = eligible.length > 0 ? eligible[0] : scores[0];
  const chosen = ACTIVITY_CATALOG.find(
    (activity) => activity.id === chosenScore.activityId
  )!;

  const destinationBuildingId = chosenScore.eligible
    ? chooseDestination(ctx, chosen)
    : null;

  const reasons: string[] = [];
  if (!chosenScore.eligible) {
    reasons.push(
      `No activity is eligible (${chosenScore.ineligibleReason}); staying put at "${chosen.label}".`
    );
  }
  reasons.push(...needReasons(chosen, ctx));
  reasons.push(...personalityReasons(chosen, ctx));
  reasons.push(
    `Seeded jitter ${chosenScore.jitter.toFixed(3)} (citizen seed ${ctx.seed}, decision ${ctx.decisionIndex}) keeps schedules varied across the population.`
  );
  if (destinationBuildingId !== null) {
    const destination = ctx.candidates.find(
      (building) => building.id === destinationBuildingId
    )!;
    reasons.push(
      `Destination: "${destination.id}" (${destination.type}) can host "${chosen.label}".`
    );
  } else {
    reasons.push(
      "No candidate building can host the activity; destination is null."
    );
  }

  return {
    activityId: chosenScore.activityId,
    destinationBuildingId,
    reasons,
    scores,
  };
}
