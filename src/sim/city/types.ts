import type { Building, Citizen } from "../../core/types/index.js";
import type { WorldDefinition } from "../../world/generation/types.js";
import type { DistrictKind } from "../../world/districts/types.js";
import type { ActivityId } from "../decision/types.js";

/** Lifecycle phase of one citizen inside the city loop. */
export type CitizenPhase = "idle" | "traveling" | "inside";

/**
 * One generated building paired with its simulation entity and provenance:
 * the placement kind selects the render-side mesh factory, and the district
 * kind drives the district-hours gating consumed by decisions.
 */
export interface CityBuilding {
  /** The simulation entity used by navigation, occupancy, and decisions. */
  readonly entity: Building;
  /** Placement kind from the world definition ("house", "grocery", ...). */
  readonly kind: string;
  /** Id of the district whose block holds this building. */
  readonly districtId: string;
  /** Neighbourhood kind of the owning district. */
  readonly districtKind: DistrictKind;
}

/** Read-only runtime state of one citizen, for renderer and inspection. */
export interface CitizenRuntimeState {
  /** The citizen entity; its position and needs are sim truth. */
  readonly citizen: Citizen;
  /** Current lifecycle phase in the city loop. */
  readonly phase: CitizenPhase;
  /** The activity the citizen decided to perform; null while idle. */
  readonly activityId: ActivityId | null;
  /** Building being traveled to or stayed at; null when there is none. */
  readonly destinationId: string | null;
}

/** Aggregate decision outcomes across the whole population. */
export interface DecisionStats {
  /** Total decisions made by every citizen since construction. */
  readonly totalDecisions: number;
  /** How many times each activity was chosen. */
  readonly byActivity: Readonly<Partial<Record<ActivityId, number>>>;
  /** Stays completed inside a building since construction. */
  readonly staysCompleted: number;
}

/**
 * Per-entity update gate consulted before each citizen's work on a tick.
 * Returning false defers that citizen for the tick; the deferred seconds
 * accumulate and are applied together when the citizen is due again, so a
 * gated citizen is slowed, never frozen. `tick` is the simulation's own
 * monotonically increasing update count (first update is tick 1).
 */
export type CitizenUpdateGate = (citizenId: string, tick: number) => boolean;

/** Options for constructing a city simulation. */
export interface CitySimulationOptions {
  /** Seed driving world generation and the whole population. */
  readonly seed?: number;
  /** Number of citizens to spawn; the default houses them all. */
  readonly population?: number;
  /** World definition; defaults to the bundled default city. */
  readonly definition?: WorldDefinition;
  /** Simulated seconds per in-world day; drives the hour of day. */
  readonly secondsPerDay?: number;
  /** Starting hour of day in [0, 24). */
  readonly startHour?: number;
  /** Optional per-citizen cadence gate; without one every citizen updates every tick. */
  readonly updateGate?: CitizenUpdateGate;
}
