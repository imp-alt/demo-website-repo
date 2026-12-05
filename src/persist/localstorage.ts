import type { WorldSnapshot, PersistedState } from "./types.js";
import { serialize, deserialize } from "./schema.js";

const STORAGE_KEY = "demo-website-repo:world-snapshot";

/**
 * Saves a world snapshot to localStorage.
 * Returns true if successful, false if localStorage is unavailable.
 */
export function save(snapshot: WorldSnapshot): boolean {
  try {
    const state: PersistedState = {
      snapshot,
      savedAt: Date.now(),
    };
    const json = JSON.stringify(serialize(state.snapshot));
    const meta = JSON.stringify({ savedAt: state.savedAt });
    localStorage.setItem(STORAGE_KEY, json);
    localStorage.setItem(`${STORAGE_KEY}:meta`, meta);
    return true;
  } catch {
    return false;
  }
}

/**
 * Loads a world snapshot from localStorage.
 * Returns the snapshot or null if unavailable/corrupt.
 */
export function load(): WorldSnapshot | null {
  try {
    const json = localStorage.getItem(STORAGE_KEY);
    if (json === null) {
      return null;
    }
    const data = JSON.parse(json) as Record<string, unknown>;
    return deserialize(data);
  } catch {
    return null;
  }
}

/**
 * Loads the full persisted state including metadata.
 * Returns null if unavailable/corrupt.
 */
export function loadWithMeta(): PersistedState | null {
  try {
    const json = localStorage.getItem(STORAGE_KEY);
    if (json === null) {
      return null;
    }
    const metaJson = localStorage.getItem(`${STORAGE_KEY}:meta`);
    const meta = metaJson ? JSON.parse(metaJson) : { savedAt: 0 };
    const data = JSON.parse(json) as Record<string, unknown>;
    return {
      snapshot: deserialize(data),
      savedAt: meta.savedAt as number,
    };
  } catch {
    return null;
  }
}

/**
 * Clears the persisted world snapshot from localStorage.
 */
export function clear(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(`${STORAGE_KEY}:meta`);
  } catch {
    // localStorage unavailable — nothing to clear
  }
}
