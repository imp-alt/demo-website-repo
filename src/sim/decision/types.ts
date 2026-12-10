import type { CitizenPersonality } from "../citizen-types.js";
import type { NeedKey } from "../needs/types.js";

/**
 * The set of activities a citizen can choose from. Each activity relieves
 * one or more needs and is hosted by one or more building types; the
 * catalog in `catalog.ts` is the single source of truth for the mapping.
 */
export type ActivityId =
  | "eat"
  | "drink"
  | "sleep"
  | "hygiene"
  | "work"
  | "job-seek"
  | "socialize"
  | "visit-friend"
  | "leisure"
  | "rest";

/**
 * Static description of one activity: what it relieves, where it can be
 * performed, which personality traits favor it, and what it costs.
 */
export interface ActivityDefinition {
  readonly id: ActivityId;
  /** Human-readable label used in decision reasons. */
  readonly label: string;
  /**
   * How much of each need (in need units, 0–1) the activity relieves.
   * Needs absent from the map are not relieved.
   */
  readonly relieves: Readonly<Partial<Record<NeedKey, number>>>;
  /**
   * Building `type` strings that can host this activity (e.g. "eat" can
   * be performed at a "commercial" restaurant or a "residential" home).
   */
  readonly hostBuildingTypes: readonly string[];
  /**
   * Utility bonus per unit of a personality trait (0–1). A trait absent
   * from the map never influences this activity's score.
   */
  readonly personalityBias: Readonly<
    Partial<Record<keyof CitizenPersonality, number>>
  >;
  /** Money required to perform the activity; 0 when free. */
  readonly cost: number;
  /** True when the citizen must have a workplace assigned to perform it. */
  readonly requiresWorkplace: boolean;
  /**
   * True when the citizen must have at least one friend whose home is
   * among the candidate buildings to perform it (see `friends` on the
   * decision context). Activities without this flag ignore friendships.
   */
  readonly requiresFriend?: boolean;
  /**
   * True when the activity is job-seeking: it is only available to a
   * citizen without a workplace, and at least one candidate building must
   * appear in `openVacancies` on the decision context (see
   * `src/sim/economy/employment`). Activities without this flag ignore
   * vacancies.
   */
  readonly requiresOpenVacancy?: boolean;
}

/**
 * A friend of the deciding citizen, as seen by the decision module.
 *
 * `homeBuildingId` is the friend's home, or null when it is unknown; the
 * decision module uses it to prefer visiting friends at their homes.
 */
export interface FriendRef {
  readonly id: string;
  readonly homeBuildingId: string | null;
}

/**
 * Minimal building view used for destination selection. The core `Building`
 * interface satisfies this structurally, so callers can pass real buildings;
 * the decision module itself stays decoupled from the full entity.
 */
export interface CandidateBuilding {
  readonly id: string;
  readonly type: string;
}

/**
 * Everything the decision function reads. Pure input: the module never
 * mutates the context or the citizen it was derived from.
 *
 * `seed` is the citizen's per-personality variation seed (typically derived
 * from the citizen id); `decisionIndex` counts this citizen's decisions so
 * seeded jitter evolves across a day and schedules stay varied.
 */
export interface DecisionContext {
  /** Current need urgency, 0 (satisfied) to 1 (maximum urgency). */
  readonly needs: Readonly<Record<NeedKey, number>>;
  /** Personality traits, or null for a citizen without traits. */
  readonly personality: CitizenPersonality | null;
  readonly homeBuildingId: string | null;
  readonly workBuildingId: string | null;
  /** Money available for activities with a cost. */
  readonly money: number;
  /** Buildings the citizen may travel to for the chosen activity. */
  readonly candidates: readonly CandidateBuilding[];
  /** Per-citizen seed driving deterministic variation between citizens. */
  readonly seed: number;
  /** 0-based index of this decision within the citizen's decision stream. */
  readonly decisionIndex: number;
  /**
   * The citizen's friends, used to boost socializing and to pick friend
   * homes as destinations. Absent or empty means no friends, and every
   * decision behaves exactly as before friendships existed.
   */
  readonly friends?: readonly FriendRef[];
  /**
   * The ids of businesses with at least one open vacancy, used to gate
   * job-seeking and to pick a vacancy-holding destination. Absent or
   * empty means no vacancies are on offer: job-seek is ineligible for
   * every citizen, and every decision behaves exactly as before
   * employment existed.
   */
  readonly openVacancies?: readonly string[];
  /**
   * Ids of candidate buildings whose district is closed at the current
   * hour (see `src/world/districts/activity.ts`). A closed building cannot
   * host an activity, so citizens choose elsewhere or stay put. Absent or
   * empty means every candidate is available, and every decision behaves
   * exactly as before district hours existed.
   */
  readonly closedBuildingIds?: readonly string[];
}

/**
 * Per-activity scoring result, kept on the Decision so a choice can be
 * inspected: why it won, and what the alternatives scored.
 */
export interface ActivityScore {
  readonly activityId: ActivityId;
  /** False when the activity cannot be performed (money, workplace, venue). */
  readonly eligible: boolean;
  /** Human-readable eligibility failure, or null when eligible. */
  readonly ineligibleReason: string | null;
  /** Sum of need urgency × relief across relieved needs. */
  readonly needScore: number;
  /** Sum of personality trait × bias across biased traits. */
  readonly personalityScore: number;
  /** Capped bonus from the citizen's friends; 0 when the activity is not
   *  friendship-driven or the citizen has no friends. */
  readonly bondScore: number;
  /** Deterministic seeded jitter in [0, JITTER_MAX). */
  readonly jitter: number;
  /** needScore + personalityScore + bondScore + jitter. */
  readonly total: number;
}

/**
 * The result of one decision: the chosen activity, where to perform it,
 * and the inspectable reasoning behind the choice.
 *
 * `destinationBuildingId` is null when no candidate can host the activity
 * (callers should treat that as "stay put"). `scores` lists every catalog
 * activity ranked by total score, highest first, so a reader can see the
 * runners-up and the eligibility verdicts.
 */
export interface Decision {
  readonly activityId: ActivityId;
  readonly destinationBuildingId: string | null;
  /** Human-readable explanation of the choice, most specific first. */
  readonly reasons: readonly string[];
  /** All catalog activities ranked by total score, highest first. */
  readonly scores: readonly ActivityScore[];
}
