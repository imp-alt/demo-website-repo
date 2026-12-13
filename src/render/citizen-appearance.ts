/**
 * Deterministic appearance archetypes for citizens.
 *
 * Every citizen resolves to exactly one archetype from a hash of their id and
 * appearance seed, so the same world seed always produces the same crowd
 * proportions, builds, and colour palettes. Age brackets and silhouette
 * variants give the diorama a populated-by-people feel without any per-citizen
 * asset work: six archetypes share four part geometries and differ only in
 * matrix scale and per-instance colour.
 */

/** One visual archetype: proportions plus a colour-blocked palette. */
export interface CitizenArchetype {
  /** Stable archetype id, e.g. `"adult-narrow"`. */
  readonly id: string;
  /** Multiplier on the shared adult body dimensions (overall stature). */
  readonly heightScale: number;
  /** Multiplier on lateral thickness (silhouette build). */
  readonly buildScale: number;
  /** Head and hands colour block. */
  readonly skinColor: number;
  /** Torso and sleeve colour block. */
  readonly shirtColor: number;
  /** Legs and trouser colour block. */
  readonly pantsColor: number;
}

/**
 * The archetype table. Heights keep adult totals inside the ~1.7–1.9-unit
 * band once scaled by {@link CITIZEN_BODY_DIMENSIONS}; children are
 * deliberately shorter and elders slightly stooped in stature only.
 */
export const CITIZEN_ARCHETYPES: readonly CitizenArchetype[] = [
  {
    id: "child-narrow",
    heightScale: 0.72,
    buildScale: 0.88,
    skinColor: 0xf0c8a0,
    shirtColor: 0xe8a13c,
    pantsColor: 0x4a6fa5,
  },
  {
    id: "child-wide",
    heightScale: 0.74,
    buildScale: 1.04,
    skinColor: 0xc68642,
    shirtColor: 0x5daa4e,
    pantsColor: 0x6b4c3b,
  },
  {
    id: "adult-narrow",
    heightScale: 1.0,
    buildScale: 0.92,
    skinColor: 0xf0c8a0,
    shirtColor: 0xc85a3a,
    pantsColor: 0x3f4a5a,
  },
  {
    id: "adult-wide",
    heightScale: 0.98,
    buildScale: 1.12,
    skinColor: 0x8d5a3b,
    shirtColor: 0x6ec4e8,
    pantsColor: 0x54483c,
  },
  {
    id: "elder-narrow",
    heightScale: 0.93,
    buildScale: 0.95,
    skinColor: 0xe3b98d,
    shirtColor: 0x9a8fb8,
    pantsColor: 0x4a4640,
  },
  {
    id: "elder-wide",
    heightScale: 0.92,
    buildScale: 1.08,
    skinColor: 0xd9a066,
    shirtColor: 0x7a8c5a,
    pantsColor: 0x5a4632,
  },
];

/** Simple integer hash for deterministic seed-based variation (FNV-1a variant). */
export function hashSeed(seed: number): number {
  let h = seed >>> 0;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = (h >> 16) ^ h;
  return h >>> 0;
}

/** 32-bit FNV-1a over a string; mixes textual ids into the seed stream. */
export function hashString(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Combines a citizen's stable id with their numeric appearance seed into one
 * deterministic random source. The same (id, seed) pair always yields the
 * same value, so appearances and idle schedules are reproducible per world
 * seed.
 */
export function citizenRandomSeed(
  citizenId: string,
  appearanceSeed: number
): number {
  return (hashString(citizenId) ^ hashSeed(appearanceSeed)) >>> 0;
}

/**
 * Resolves the archetype for a numeric seed. Different seeds spread across
 * the whole table; the mapping is a pure function of the seed.
 */
export function resolveArchetype(randomSeed: number): CitizenArchetype {
  const index = hashSeed(randomSeed) % CITIZEN_ARCHETYPES.length;
  return CITIZEN_ARCHETYPES[index];
}

/** Minimal citizen shape the appearance resolver reads; keeps tests light. */
export interface AppearanceSubject {
  readonly id: string;
  readonly identity?: { readonly appearanceSeed?: number };
}

/**
 * Resolves a citizen's appearance deterministically from their id and
 * appearance seed (falling back to a caller-supplied index when the entity
 * carries no identity, matching the crowd renderer's historic seed rule).
 */
export function resolveCitizenAppearance(
  citizen: AppearanceSubject,
  fallbackIndex = 0
): CitizenArchetype {
  const seed = citizen.identity?.appearanceSeed ?? fallbackIndex;
  return resolveArchetype(citizenRandomSeed(citizen.id, seed));
}
