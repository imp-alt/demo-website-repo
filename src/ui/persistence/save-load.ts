import type { Position } from "../../core/types/index.js";
import type { Building } from "../../core/types/building.js";
import type { Citizen } from "../../core/types/citizen.js";
import type { NavGraph } from "../../nav/types.js";
import { CURRENT_VERSION } from "../../persist/schema.js";
import type { SimConfig, WorldSnapshot } from "../../persist/types.js";

/** Smallest population the world generator accepts; matches main.ts bounds. */
export const MIN_POPULATION = 1;
/** Largest population offered in the UI; above this the demo stops scaling. */
export const MAX_POPULATION = 4000;

/** The live-world slice a snapshot is assembled from. */
export interface SnapshotInputs {
  readonly seed: number;
  readonly cameraPosition: Position;
  readonly cameraTarget: Position;
  readonly config: SimConfig;
  readonly buildings: readonly Building[];
  readonly citizens: readonly Citizen[];
  readonly navGraph: NavGraph;
}

/** Assembles the v1 WorldSnapshot from the live world, camera, and controls. */
export function buildWorldSnapshot(inputs: SnapshotInputs): WorldSnapshot {
  return {
    version: CURRENT_VERSION,
    seed: inputs.seed,
    camera: {
      position: { ...inputs.cameraPosition },
      target: { ...inputs.cameraTarget },
    },
    config: { ...inputs.config },
    buildings: inputs.buildings,
    citizens: inputs.citizens,
    navGraph: inputs.navGraph,
  };
}

/** A validated numeric input, or the reason a person sees when it is refused. */
export type ValidatedInput =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly reason: string };

/** Parses a population input: an integer within [MIN_POPULATION, MAX_POPULATION]. */
export function parsePopulationInput(raw: string): ValidatedInput {
  const value = Number(raw.trim());
  if (!Number.isInteger(value)) {
    return {
      ok: false,
      reason: `Population must be a whole number between ${MIN_POPULATION} and ${MAX_POPULATION}.`,
    };
  }
  if (value < MIN_POPULATION || value > MAX_POPULATION) {
    return {
      ok: false,
      reason: `Population must be between ${MIN_POPULATION} and ${MAX_POPULATION}.`,
    };
  }
  return { ok: true, value };
}

/** Parses a seed input: a positive integer (the generator rejects zero and below). */
export function parseSeedInput(raw: string): ValidatedInput {
  const value = Number(raw.trim());
  if (!Number.isInteger(value)) {
    return { ok: false, reason: "Seed must be a whole number." };
  }
  if (value <= 0) {
    return { ok: false, reason: "Seed must be a positive whole number." };
  }
  return { ok: true, value };
}

/** Query parameters owned by world state; unrelated ones (?perf) survive navigation. */
const OWNED_PARAMS: readonly string[] = [
  "seed",
  "population",
  "speed",
  "paused",
  "cx",
  "cy",
  "cz",
  "tx",
  "ty",
  "tz",
];

/**
 * Applies a patch of query parameters to an existing search string. A null
 * value removes the parameter; every other parameter (e.g. ?perf) is kept,
 * so navigation never drops unrelated state. Returns the new search string
 * without the leading "?".
 */
export function applyParams(
  currentSearch: string,
  patch: Readonly<Record<string, string | null>>
): string {
  const params = new URLSearchParams(currentSearch);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      params.delete(key);
    } else {
      params.set(key, value);
    }
  }
  return params.toString();
}

/** Clears every world-state parameter while preserving unrelated ones. */
export function clearWorldParams(currentSearch: string): string {
  const patch: Record<string, string | null> = {};
  for (const key of OWNED_PARAMS) {
    patch[key] = null;
  }
  return applyParams(currentSearch, patch);
}
