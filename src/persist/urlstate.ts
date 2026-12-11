import type { URLState } from "./types.js";
import type { Position } from "../core/types/index.js";

/**
 * Parses URL parameters for seed, camera, and config state.
 * Handles missing/malformed params gracefully by returning null for each.
 */
export function parseURL(search: string): URLState {
  const params = new URLSearchParams(search);

  const seed = params.has("seed") ? parseIntOr(params.get("seed"), null) : null;
  const population = params.has("population")
    ? parseIntOr(params.get("population"), null)
    : null;
  const speed = params.has("speed")
    ? parseFloatOr(params.get("speed"), null)
    : null;
  const paused = params.has("paused") ? parseBool(params.get("paused")) : null;

  const cameraPosition = parsePosition(params, "cx", "cy", "cz");
  const cameraTarget = parsePosition(params, "tx", "ty", "tz");

  return {
    seed,
    population,
    cameraPosition,
    cameraTarget,
    speed,
    paused,
  };
}

/**
 * Encodes URL state into a query string (without leading ?).
 * Only includes non-null values.
 */
export function encodeURL(state: URLState): string {
  const params = new URLSearchParams();

  if (state.seed !== null) {
    params.set("seed", String(state.seed));
  }
  if (state.population !== null) {
    params.set("population", String(state.population));
  }
  if (state.speed !== null) {
    params.set("speed", String(state.speed));
  }
  if (state.paused !== null) {
    params.set("paused", state.paused ? "1" : "0");
  }
  if (state.cameraPosition !== null) {
    params.set("cx", String(state.cameraPosition.x));
    params.set("cy", String(state.cameraPosition.y));
    params.set("cz", String(state.cameraPosition.z));
  }
  if (state.cameraTarget !== null) {
    params.set("tx", String(state.cameraTarget.x));
    params.set("ty", String(state.cameraTarget.y));
    params.set("tz", String(state.cameraTarget.z));
  }

  return params.toString();
}

/**
 * Writes the URL state to the browser's address bar via history.replaceState.
 * No-op if history is unavailable.
 */
export function writeURL(state: URLState): void {
  try {
    const query = encodeURL(state);
    const base = window.location.pathname;
    const newUrl = query ? `${base}?${query}` : base;
    history.replaceState(null, "", newUrl);
  } catch {
    // history API unavailable — no-op
  }
}

/**
 * Reads URL state from the current window.location.search.
 */
export function readURL(): URLState {
  return parseURL(window.location.search);
}

function parseIntOr(
  value: string | null,
  fallback: number | null
): number | null {
  if (value === null) return fallback;
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? fallback : n;
}

function parseFloatOr(
  value: string | null,
  fallback: number | null
): number | null {
  if (value === null) return fallback;
  const n = parseFloat(value);
  return Number.isNaN(n) ? fallback : n;
}

function parseBool(value: string | null): boolean | null {
  if (value === null) return null;
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return null;
}

function parsePosition(
  params: URLSearchParams,
  xKey: string,
  yKey: string,
  zKey: string
): Position | null {
  const x = params.get(xKey);
  const y = params.get(yKey);
  const z = params.get(zKey);
  if (x === null || y === null || z === null) return null;

  const nx = parseFloat(x);
  const ny = parseFloat(y);
  const nz = parseFloat(z);
  if (Number.isNaN(nx) || Number.isNaN(ny) || Number.isNaN(nz)) return null;

  return { x: nx, y: ny, z: nz };
}
