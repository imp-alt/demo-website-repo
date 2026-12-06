import type { Citizen } from "../core/types/index.js";
import type { Position } from "../core/types/index.js";
import type {
  CitizenIdentity,
  CitizenNeeds,
  CitizenPersonality,
} from "./citizen-types.js";

/**
 * Creates a citizen entity with identity, needs, and optional personality.
 *
 * The returned object satisfies the frozen Citizen interface (id, name,
 * position, needs as Record<string, number>, money, currentActivity,
 * homeBuildingId, workBuildingId) and also carries the richer typed
 * fields (identity, needs as CitizenNeeds, personality) for downstream
 * simulation modules.
 *
 * Needs are initialized to 0 (fully satisfied). Personality is null
 * unless explicitly provided.
 */
export function createCitizen(
  id: string,
  name: string,
  seed: number,
  position?: Position,
  personality?: CitizenPersonality | null
): Citizen & {
  readonly identity: CitizenIdentity;
  readonly typedNeeds: CitizenNeeds;
  readonly personality: CitizenPersonality | null;
} {
  const identity: CitizenIdentity = {
    id,
    name,
    age: 30,
    appearanceSeed: seed,
  };

  const needs: CitizenNeeds = {
    hunger: 0,
    thirst: 0,
    energy: 0,
    hygiene: 0,
    comfort: 0,
    social: 0,
    leisure: 0,
  };

  const pos: Position = position ?? { x: 0, y: 0, z: 0 };

  return {
    // Frozen Citizen interface fields:
    id,
    name,
    position: pos,
    needs: { ...needs } as Record<string, number>,
    money: { amount: 0, currency: "USD" },
    currentActivity: "idle",
    homeBuildingId: null,
    workBuildingId: null,
    // Extended typed fields:
    identity,
    typedNeeds: needs,
    personality: personality ?? null,
  };
}
