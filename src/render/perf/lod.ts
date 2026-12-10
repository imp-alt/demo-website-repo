import { GEOMETRY_REUSE_RULES } from "../geometry-conventions.js";

/** Detail tiers named by the geometry conventions' distance bands. */
export type LodTier = 0 | 1 | 2;

/**
 * Maps a camera distance to the LOD tier the geometry conventions define:
 * tier 0 (full detail) within 50 units, tier 1 (reduced) within 150 units,
 * tier 2 (billboard/simplified) beyond. A distance exactly on a band edge
 * belongs to the nearer, more detailed tier, and negative distances clamp
 * to tier 0. The thresholds come from GEOMETRY_REUSE_RULES so render code
 * and asset cards agree on one definition.
 */
export function selectLodTier(distance: number): LodTier {
  const clamped = Math.max(0, distance);
  if (clamped <= GEOMETRY_REUSE_RULES.lod0MaxDistance) {
    return 0;
  }
  if (clamped <= GEOMETRY_REUSE_RULES.lod1MaxDistance) {
    return 1;
  }
  return 2;
}
