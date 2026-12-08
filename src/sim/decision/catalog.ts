import type { ActivityDefinition, ActivityId } from "./types.js";

/**
 * The activity catalog: the single source of truth for what activities
 * exist, which needs they relieve, which building types host them, which
 * personality traits favor them, and what they cost.
 *
 * Building types are the coarse `type` strings used by the building
 * entities today ("residential", "commercial", "civic", "industrial");
 * role refinement (restaurant vs office vs grocery) happens later through
 * the candidate buildings passed in the decision context, not through new
 * building types here.
 */
export const ACTIVITY_CATALOG: readonly ActivityDefinition[] = [
  {
    id: "eat",
    label: "eat a meal",
    relieves: { hunger: 1.0 },
    hostBuildingTypes: ["commercial", "residential"],
    personalityBias: {},
    cost: 5,
    requiresWorkplace: false,
  },
  {
    id: "drink",
    label: "get a drink",
    relieves: { thirst: 1.0 },
    hostBuildingTypes: ["commercial", "residential"],
    personalityBias: {},
    cost: 2,
    requiresWorkplace: false,
  },
  {
    id: "sleep",
    label: "sleep at home",
    relieves: { energy: 1.0 },
    hostBuildingTypes: ["residential"],
    personalityBias: {},
    cost: 0,
    requiresWorkplace: false,
  },
  {
    id: "hygiene",
    label: "wash up at home",
    relieves: { hygiene: 1.0 },
    hostBuildingTypes: ["residential"],
    personalityBias: {},
    cost: 0,
    requiresWorkplace: false,
  },
  {
    id: "work",
    label: "work at the workplace",
    relieves: { comfort: 0.2 },
    hostBuildingTypes: ["commercial", "industrial"],
    personalityBias: { industriousness: 0.6 },
    cost: 0,
    requiresWorkplace: true,
  },
  {
    id: "job-seek",
    label: "look for a job",
    relieves: {},
    hostBuildingTypes: ["commercial"],
    personalityBias: { industriousness: 0.6 },
    cost: 0,
    requiresWorkplace: false,
    requiresOpenVacancy: true,
  },
  {
    id: "socialize",
    label: "socialize with others",
    relieves: { social: 1.0 },
    hostBuildingTypes: ["civic", "commercial"],
    personalityBias: { sociability: 0.8 },
    cost: 3,
    requiresWorkplace: false,
  },
  {
    id: "visit-friend",
    label: "visit a friend",
    relieves: { social: 1.0 },
    hostBuildingTypes: ["residential"],
    personalityBias: { sociability: 0.5 },
    cost: 0,
    requiresWorkplace: false,
    requiresFriend: true,
  },
  {
    id: "leisure",
    label: "spend leisure time",
    relieves: { leisure: 1.0 },
    hostBuildingTypes: ["civic", "residential"],
    personalityBias: { adventurousness: 0.5 },
    cost: 4,
    requiresWorkplace: false,
  },
  {
    id: "rest",
    label: "rest and relax",
    relieves: { comfort: 0.6, energy: 0.3 },
    hostBuildingTypes: ["residential", "civic"],
    personalityBias: {},
    cost: 0,
    requiresWorkplace: false,
  },
];

/** Look up a catalog entry by id. */
export function getActivity(id: ActivityId): ActivityDefinition {
  const activity = ACTIVITY_CATALOG.find((entry) => entry.id === id);
  if (!activity) {
    throw new Error(`Unknown activity id: ${id}`);
  }
  return activity;
}
