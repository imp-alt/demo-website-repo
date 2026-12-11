import * as THREE from "three";
import type { SceneLights } from "../lighting.js";
import { windowMaterial } from "../materials.js";
import { lampMaterial } from "../../world/furniture/furniture-geometry.js";

/** Daytime sky colour (matches the scene's initial background). */
const DAY_SKY = new THREE.Color(0x87ceeb);

/** Deep night sky: dark blue, faintly warm at the horizon from city glow. */
const NIGHT_SKY = new THREE.Color(0x0b1026);

/** Warm orange pushed into the sky during dawn/dusk. */
const DUSK_WARM = new THREE.Color(0xe8834a);

/** Noon sun colour: warm white. */
const NOON_SUN = new THREE.Color(0xfff2d9);

/** Low sun colour near the horizon: deep orange. */
const HORIZON_SUN = new THREE.Color(0xffa85e);

/** Night "sun" stand-in: cool moonlight so shadows stay soft, not black. */
const MOONLIGHT = new THREE.Color(0x9db8e8);

/** Sun altitude (radians above horizon) at which it counts as full day. */
const DAY_ALTITUDE = 0.25;

/** Sun altitude below which it counts as full night. */
const NIGHT_ALTITUDE = -0.15;

/** Altitude band around the horizon where the dusk/sky tint peaks. */
const DUSK_BAND = 0.3;

/** Emissive intensity of building windows when fully night. */
const WINDOW_EMISSIVE_AT_NIGHT = 1.0;

/** Emissive intensity of streetlight lamps when fully night. */
const LAMP_EMISSIVE_AT_NIGHT = 1.6;

/** Distance from the origin the directional light sits at. */
const LIGHT_DISTANCE = 80;

/** Clamp x into [min, max]. */
function clamp(x: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, x));
}

/** Smoothstep interpolation; edges may be given in either order. */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** How far below/above the horizon the sun is, as a fraction of a day. */
function sunAltitude(timeOfDay: number): number {
  // Sun rises at 06:00, peaks at noon, sets at 18:00; the sine keeps the
  // altitude continuous across midnight so dawn/dusk transitions are smooth.
  const angle = (Math.PI * (timeOfDay - 6)) / 12;
  return Math.sin(angle);
}

/** Sun direction unit vector for the given altitude (east→west arc). */
function sunDirection(altitude: number, target: THREE.Vector3): THREE.Vector3 {
  const angle = Math.asin(clamp(altitude, -1, 1));
  target.set(Math.cos(angle), altitude, 0.35);
  return target.normalize();
}

/** 0 in full day, 1 in full night; smooth across dawn and dusk. */
export function nightFactor(altitude: number): number {
  return smoothstep(NIGHT_ALTITUDE, DAY_ALTITUDE, -altitude);
}

/** How strongly the sky picks up the warm dusk tint (peaks at horizon). */
function duskFactor(altitude: number): number {
  const band = 1 - Math.abs(altitude) / DUSK_BAND;
  return clamp(band, 0, 1) * clamp(Math.abs(altitude) / 0.02, 0, 1);
}

/** The full lighting state derived from one instant of the day. */
export interface DayNightState {
  /** Hour of day in [0, 24). */
  readonly timeOfDay: number;
  /** Unit vector from the scene centre toward the sun (or moon at night). */
  readonly sunDirection: THREE.Vector3;
  /** Directional light intensity. */
  readonly sunIntensity: number;
  /** Directional light colour (sun by day, moonlight by night). */
  readonly sunColor: THREE.Color;
  readonly ambientIntensity: number;
  readonly hemiIntensity: number;
  /** Sky colour for the scene background. */
  readonly skyColor: THREE.Color;
  /** 0 in full day, 1 in full night. */
  readonly night: number;
  /** Emissive intensity for shared building windows. */
  readonly windowEmissive: number;
  /** Emissive intensity for streetlight lamp heads. */
  readonly lampEmissive: number;
}

const scratchDirection = new THREE.Vector3();

/**
 * Pure state math: given an hour of day, derive every value the renderer
 * needs. No renderer, scene, or clock required — safe for headless tests.
 */
export function computeDayNightState(timeOfDay: number): DayNightState {
  const hour = ((timeOfDay % 24) + 24) % 24;
  const altitude = sunAltitude(hour);
  const night = nightFactor(altitude);
  const day = 1 - night;

  sunDirection(altitude, scratchDirection);
  // The sun keeps orbiting below the horizon at night: the direction stays
  // continuous through dusk/dawn (no shadow pop), and the ground occludes
  // the faint moonlight fill so the scene is lit by ambient + emissives.

  // Sun colour: moonlight while well below the horizon, warm orange near
  // the horizon, warm white high up — blended so there is no colour pop
  // across sunset/sunrise.
  const sunColor = MOONLIGHT.clone();
  sunColor.lerp(HORIZON_SUN, smoothstep(-0.15, 0.05, altitude));
  sunColor.lerp(NOON_SUN, smoothstep(0, 0.5, altitude));

  // Sky: day↔night blend, tinted warm while the sun sits near the horizon.
  const skyColor = DAY_SKY.clone().lerp(NIGHT_SKY, night);
  skyColor.lerp(DUSK_WARM, duskFactor(altitude) * 0.55);

  return {
    timeOfDay: hour,
    sunDirection: scratchDirection.clone(),
    sunIntensity: day * 1.0 + night * 0.18,
    sunColor,
    ambientIntensity: 0.12 + day * 0.28,
    hemiIntensity: 0.1 + day * 0.2,
    skyColor,
    night,
    windowEmissive: night * WINDOW_EMISSIVE_AT_NIGHT,
    lampEmissive: night * LAMP_EMISSIVE_AT_NIGHT,
  };
}

/** Options for the DayNightSystem. */
export interface DayNightOptions {
  /** Real seconds for one in-world day. Default 240 (four minutes), the
   * live world's simulated day at 1× speed. */
  readonly secondsPerDay?: number;
  /** Starting hour of day in [0, 24). Default 14 (afternoon). */
  readonly startHour?: number;
}

/**
 * Advances a time-of-day and applies the resulting lighting state to the
 * scene. `apply` writes only into values it owns (scene background colour,
 * the light bundle, and the shared window/lamp materials), so it is safe to
 * call every frame.
 */
export class DayNightSystem {
  private timeOfDay: number;
  private readonly secondsPerDay: number;

  constructor(options: DayNightOptions = {}) {
    this.secondsPerDay = options.secondsPerDay ?? 240;
    if (this.secondsPerDay <= 0) {
      throw new RangeError("secondsPerDay must be positive");
    }
    this.timeOfDay = (((options.startHour ?? 14) % 24) + 24) % 24;
  }

  /** Current hour of day in [0, 24). */
  get hour(): number {
    return this.timeOfDay;
  }

  /** Advance the day by `dtSeconds` real seconds (may exceed one day). */
  advance(dtSeconds: number): void {
    this.timeOfDay =
      (this.timeOfDay + (dtSeconds * 24) / this.secondsPerDay) % 24;
    if (this.timeOfDay < 0) this.timeOfDay += 24;
  }

  /** Jump the clock to a specific hour of day, wrapped into [0, 24). */
  setHour(hour: number): void {
    this.timeOfDay = ((hour % 24) + 24) % 24;
  }

  /** The lighting state for the current hour. */
  getState(): DayNightState {
    return computeDayNightState(this.timeOfDay);
  }

  /**
   * Write the current state onto the scene: background colour, the light
   * bundle intensities/colours/position, and window/lamp emissives.
   * Returns the state written, so consumers that must stay in sync with
   * the sky (fog colour) read the same instant rather than recomputing one.
   */
  apply(scene: THREE.Scene, lights: SceneLights): DayNightState {
    const state = this.getState();

    if (scene.background instanceof THREE.Color) {
      scene.background.copy(state.skyColor);
    } else {
      scene.background = state.skyColor.clone();
    }

    lights.ambient.intensity = state.ambientIntensity;
    lights.hemi.intensity = state.hemiIntensity;
    lights.directional.intensity = state.sunIntensity;
    lights.directional.color.copy(state.sunColor);
    lights.directional.position
      .copy(state.sunDirection)
      .multiplyScalar(LIGHT_DISTANCE);

    windowMaterial.emissiveIntensity = state.windowEmissive;
    lampMaterial.emissiveIntensity = state.lampEmissive;

    return state;
  }
}
