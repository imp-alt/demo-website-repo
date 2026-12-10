/**
 * A deterministic pseudo-random generator driven by a single integer seed.
 *
 * The same seed always produces the same stream of values, on every run and
 * platform: no Math.random, no Date, no iteration over unordered input. This
 * is what makes a generated world reproducible from its seed.
 */

/** FNV-1a-style 32-bit hash mixing the seed with a label string. */
function hashSeed(seed: number, label: string): number {
  const text = `${seed}:${label}`;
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
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A seeded random stream. Values are drawn in call order; two streams built
 * from the same seed and queried in the same order stay identical forever.
 */
export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform integer in [minInclusive, maxExclusive). */
  nextInt(minInclusive: number, maxExclusive: number): number;
  /** Uniform float in [min, max). */
  nextFloat(min: number, max: number): number;
  /** One element of `items`, uniformly chosen; throws on an empty array. */
  pick<T>(items: readonly T[]): T;
}

/** Creates a random stream fully determined by `seed`. */
export function createRng(seed: number, label = "world"): Rng {
  const rand = mulberry32(hashSeed(seed, label));
  return {
    next: rand,
    nextInt(minInclusive, maxExclusive) {
      if (!Number.isInteger(minInclusive) || !Number.isInteger(maxExclusive)) {
        throw new Error("Rng.nextInt bounds must be integers");
      }
      if (maxExclusive <= minInclusive) {
        throw new Error("Rng.nextInt maxExclusive must exceed minInclusive");
      }
      return minInclusive + Math.floor(rand() * (maxExclusive - minInclusive));
    },
    nextFloat(min, max) {
      return min + rand() * (max - min);
    },
    pick(items) {
      if (items.length === 0) {
        throw new Error("Rng.pick requires at least one item");
      }
      return items[Math.floor(rand() * items.length)];
    },
  };
}
