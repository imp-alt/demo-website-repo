import type { Position } from "../core/types/index.js";

/**
 * Identity fields for a citizen entity.
 *
 * The id is a stable unique identifier. The name is a display name.
 * The age is in years. The appearanceSeed drives deterministic visual
 * variation so citizens are distinguishable.
 */
export interface CitizenIdentity {
  readonly id: string;
  readonly name: string;
  readonly age: number;
  readonly appearanceSeed: number;
}

/**
 * Need fields for a citizen entity.
 *
 * All values are in the range [0, 1] where 0 means the need is fully
 * satisfied and 1 means it is at maximum urgency. Needs are initialized
 * to 0 (fully satisfied) and accumulate over time (M2.1).
 */
export interface CitizenNeeds {
  readonly hunger: number;
  readonly thirst: number;
  readonly energy: number;
  readonly hygiene: number;
  readonly comfort: number;
  readonly social: number;
  readonly leisure: number;
}

/**
 * Personality traits for a citizen entity.
 *
 * Traits influence decision-making (M2.2). All values are in [0, 1].
 * Personality is optional; a citizen without personality traits uses
 * default behaviour.
 */
export interface CitizenPersonality {
  readonly sociability: number;
  readonly industriousness: number;
  readonly adventurousness: number;
}

/**
 * A fully-typed citizen entity combining identity, needs, personality,
 * and the fields required by the frozen Citizen interface.
 *
 * The `needs` field is a CitizenNeeds object which is structurally
 * compatible with `Record<string, number>` (the frozen Citizen interface
 * uses Record<string, number> for needs).
 */
export interface CitizenEntity {
  readonly identity: CitizenIdentity;
  readonly needs: CitizenNeeds;
  readonly personality: CitizenPersonality | null;
  readonly position: Position;
  readonly money: { readonly amount: number; readonly currency: string };
  readonly currentActivity: string | null;
  readonly homeBuildingId: string | null;
  readonly workBuildingId: string | null;
}
