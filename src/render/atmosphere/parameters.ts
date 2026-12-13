import * as THREE from "three";
import type { AdaptiveLevel } from "../perf/frame-budget.js";

/**
 * Pure atmosphere math: fog colour and density derived from the day/night
 * sky state, and the render-path policy per adaptive level. No renderer,
 * scene, or clock required — safe for headless tests, mirroring the
 * computeDayNightState conventions in src/render/daynight.
 */

/** Day horizon haze: warm cream light, matching the palette's wall tone. */
const DAY_HAZE = new THREE.Color(0xf2e7cf);

/** Night horizon haze: deep blue-black, a touch lighter than the night sky. */
const NIGHT_HAZE = new THREE.Color(0x131a33);

/** How far the fog colour moves from the pure sky colour toward the haze. */
const HAZE_BLEND = 0.3;

/**
 * Default aerial-perspective density. FogExp2 attenuates by exp(-(ρ·d)²):
 * at ρ = 0.0006 the far map corner (~1200 units away at full zoom-out) keeps
 * ~60% contrast while street-range views stay clear, so hills, rivers, and
 * lakes read across the whole expanded orbit envelope.
 */
export const DEFAULT_FOG_DENSITY = 0.0006;

/** Lower bound on fog density; zero would disable the effect entirely. */
export const MIN_FOG_DENSITY = 0.0002;

/** Upper bound on fog density; beyond this the expanded region would be obscured. */
export const MAX_FOG_DENSITY = 0.0012;

/** Clamp x into [min, max]. */
function clamp(x: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, x));
}

/** The full fog state derived from one instant of the day. */
export interface AtmosphereState {
  /** Colour distant geometry fades toward; tracks the sky continuously. */
  readonly fogColor: THREE.Color;
  /** Aerial-perspective density, always positive and within the bounds. */
  readonly fogDensity: number;
}

/** Options for computeAtmosphereState. */
export interface AtmosphereParameters {
  /** Density override; clamped into [MIN_FOG_DENSITY, MAX_FOG_DENSITY]. */
  readonly fogDensity?: number;
}

/**
 * Derive the fog parameters for one frame's sky state. The colour stays a
 * bounded blend of the sky and the time-of-day haze so the horizon reads as
 * depth, never as a wall hiding the city.
 */
export function computeAtmosphereState(
  skyColor: THREE.Color,
  night: number,
  parameters: AtmosphereParameters = {}
): AtmosphereState {
  const clampedNight = clamp(night, 0, 1);
  const requestedDensity = parameters.fogDensity ?? DEFAULT_FOG_DENSITY;
  const density = Number.isFinite(requestedDensity)
    ? clamp(requestedDensity, MIN_FOG_DENSITY, MAX_FOG_DENSITY)
    : DEFAULT_FOG_DENSITY;

  const haze = DAY_HAZE.clone().lerp(NIGHT_HAZE, clampedNight);
  return {
    fogColor: skyColor.clone().lerp(haze, HAZE_BLEND),
    fogDensity: density,
  };
}

/** Where one frame is drawn: through the post chain, or straight to screen. */
export type RenderPath = "composer" | "plain";

/**
 * Post-processing costs real frames, so the chain runs only while the frame
 * budget holds full detail; reduced and minimal levels degrade to plain
 * rendering (fog stays — it is a few uniform-driven instructions per
 * fragment, not a pass).
 */
export function renderPathForLevel(level: AdaptiveLevel): RenderPath {
  return level === "full" ? "composer" : "plain";
}
