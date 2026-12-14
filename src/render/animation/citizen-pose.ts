/**
 * Citizen gait poses derived purely from simulated movement.
 *
 * Every component — stride phase, heading, lean, bob — advances only from
 * walked distance, so pausing the simulation or standing still freezes the
 * pose: there is no wall-clock loop here to be decorative.
 */

/**
 * World units one full stride cycle covers. The phase advances with walked
 * distance — never with wall-clock time — so the gait freezes exactly when
 * the simulation stops moving the citizen and slows exactly when congestion
 * slows the walk.
 */
export const STRIDE_CYCLE_WORLD_UNITS = 2.4;

/** Phase radians gained per world unit walked. */
export const STRIDE_PHASE_PER_UNIT = (Math.PI * 2) / STRIDE_CYCLE_WORLD_UNITS;

/** Peak vertical offset of the walking bob, in world units (±0.05 band). */
export const BOB_AMPLITUDE = 0.05;

/** Peak leg swing about the hip, in radians (±25°). */
export const LEG_SWING_AMPLITUDE = (25 * Math.PI) / 180;

/** Peak arm swing about the shoulder, in radians (±20°, opposite the legs). */
export const ARM_SWING_AMPLITUDE = (20 * Math.PI) / 180;

/** Forward lean held while walking, in radians around the local X axis. */
export const FORWARD_LEAN = 0.12;

/** Below this step length a citizen counts as standing still. */
export const MOVEMENT_EPSILON = 1e-4;

/** One citizen's mutable pose state between sweeps. */
export interface CitizenPoseState {
  /** Accumulated stride phase in radians. */
  phase: number;
  /** Last heading in radians (local +Z along travel); kept while idle. */
  yaw: number;
}

/** Creates fresh neutral pose state for a citizen that has not moved yet. */
export function createCitizenPoseState(): CitizenPoseState {
  return { phase: 0, yaw: 0 };
}

/** The pose one sweep writes into the crowd batch. */
export interface CitizenPose {
  /** Facing in radians: travel direction while moving, held heading at rest. */
  readonly yaw: number;
  /** Forward lean in radians; zero whenever the citizen is not walking. */
  readonly lean: number;
  /** Vertical bob offset; always ≥ 0 so the body never sinks below ground. */
  readonly bobY: number;
  /** Left-leg swing about the hip in radians; the right leg mirrors it.
   * Zero whenever the citizen is not walking. */
  readonly legSwing: number;
  /** Left-arm swing about the shoulder in radians; opposite the left leg,
   * mirroring on the right side. Zero whenever the citizen is not walking. */
  readonly armSwing: number;
  /** True while this step length counts as actual movement. */
  readonly moving: boolean;
}

/**
 * Advances one citizen's gait by a simulated step `(dx, dz)` and returns the
 * pose to draw.
 *
 * Walking advances the stride phase by the walked distance, faces the step
 * direction, leans forward, bobs on the sine of the phase, and swings the
 * legs ±25° about the hips with the arms counter-swinging ±20° about the
 * shoulders (left leg and left arm oppose each other). Standing still
 * settles to the neutral upright pose — no lean, bob, or swing — while
 * keeping the last heading. With `animatePoses` off (reduced motion), the
 * cyclic components stay suppressed and the phase does not advance; only the
 * static facing still follows travel.
 */
export function advanceCitizenPose(
  state: CitizenPoseState,
  dx: number,
  dz: number,
  animatePoses = true
): CitizenPose {
  const distance = Math.hypot(dx, dz);
  if (distance < MOVEMENT_EPSILON) {
    // Settled: hold the heading, drop every cyclic component.
    return {
      yaw: state.yaw,
      lean: 0,
      bobY: 0,
      legSwing: 0,
      armSwing: 0,
      moving: false,
    };
  }

  const yaw = Math.atan2(dx, dz);
  state.yaw = yaw;
  if (!animatePoses) {
    return {
      yaw,
      lean: 0,
      bobY: 0,
      legSwing: 0,
      armSwing: 0,
      moving: true,
    };
  }

  state.phase += distance * STRIDE_PHASE_PER_UNIT;
  const stride = Math.sin(state.phase);
  return {
    yaw,
    lean: FORWARD_LEAN,
    bobY: BOB_AMPLITUDE * Math.abs(stride),
    legSwing: LEG_SWING_AMPLITUDE * stride,
    armSwing: -ARM_SWING_AMPLITUDE * stride,
    moving: true,
  };
}
