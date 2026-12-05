import type { WorldSnapshot } from "./types.js";

/** The current schema version for world snapshots. */
export const CURRENT_VERSION = 1;

/**
 * Migrates a snapshot from an older version to the current version.
 * Currently identity for v1; hook for future versions.
 */
export function migrate(snapshot: WorldSnapshot): WorldSnapshot {
  if (snapshot.version === CURRENT_VERSION) {
    return snapshot;
  }
  // Future: add migration steps for older versions here.
  // For now, return as-is (identity migration for v1).
  return snapshot;
}

/**
 * Serializes a WorldSnapshot to a JSON-safe plain object.
 * Strips readonly modifiers by producing a mutable deep copy.
 */
export function serialize(snapshot: WorldSnapshot): Record<string, unknown> {
  return JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>;
}

/**
 * Deserializes a plain object into a WorldSnapshot, running migration
 * if the version is older than CURRENT_VERSION.
 */
export function deserialize(data: Record<string, unknown>): WorldSnapshot {
  const snapshot = data as unknown as WorldSnapshot;
  return migrate(snapshot);
}
