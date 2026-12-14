/**
 * Subtle idle motion for standing citizens, driven purely by simulated time.
 *
 * Two independent channels keep idle bodies from freezing completely:
 * a slow weight shift (torso roll alternating sides every ~3 s) and an
 * occasional look-around (head yaw to a new target every ~5–8 s). Both are
 * deterministic functions of a per-citizen seed and the simulated-time
 * value handed in by the caller, so the same world seed always produces
 * the same idle choreography, and pausing the simulation freezes it —
 * there is no wall-clock loop here.
 */

import { hashSeed } from "../citizen-appearance.js";

/** Peak torso roll of the weight shift, in radians (±3°). */
export const WEIGHT_SHIFT_AMPLITUDE = (3 * Math.PI) / 180;

/** Full period of the weight-shift cycle in simulated seconds; the lean
 * alternates sides every half period (~3 s), as documented. */
export const WEIGHT_SHIFT_PERIOD_SECONDS = 6;

/** Peak head yaw of the look-around, in radians (±15°). */
export const HEAD_TURN_AMPLITUDE = (15 * Math.PI) / 180;

/** Look-around segment bounds in simulated seconds: each hold lasts a
 * seeded duration drawn uniformly from this window (~5–8 s). */
export const HEAD_TURN_MIN_SECONDS = 5;
export const HEAD_TURN_MAX_SECONDS = 8;

/** Seconds over which the head eases between successive targets. */
export const HEAD_TURN_BLEND_SECONDS = 0.8;

const TWO_PI = Math.PI * 2;

/** Deterministic per-(seed, channel) uniform in [0, 1). */
function unitRandom(seed: number, channel: number): number {
  return (
    (hashSeed((seed ^ Math.imul(channel + 1, 0x9e3779b1)) >>> 0) % 0x1000000) /
    0x1000000
  );
}

/** Mutable idle state for one citizen between sweeps. */
export interface CitizenIdleState {
  /** Per-citizen phase offset of the weight-shift cycle, in radians. */
  readonly rollOffset: number;
  /** Segment index of the current head-turn hold. */
  segment: number;
  /** Simulated time at which the current segment began. */
  segmentStart: number;
  /** Head yaw held for the current segment. */
  target: number;
  /** Head yaw blended out of at the segment start. */
  from: number;
}

/** Creates idle state for one citizen from its deterministic random seed. */
export function createCitizenIdleState(randomSeed: number): CitizenIdleState {
  return {
    rollOffset: unitRandom(randomSeed, 0) * TWO_PI,
    segment: 0,
    segmentStart: 0,
    target: 0,
    from: 0,
  };
}

/** The idle pose one sweep writes alongside the gait pose. */
export interface CitizenIdlePose {
  /** Torso roll in radians about the local Z axis; zero while moving or
   * when poses are switched off. */
  readonly torsoRoll: number;
  /** Extra head yaw in radians; zero while moving or when poses are off. */
  readonly headYaw: number;
}

const NEUTRAL_IDLE: CitizenIdlePose = { torsoRoll: 0, headYaw: 0 };

/** Hold duration for segment `segment`, in simulated seconds. */
function segmentDuration(randomSeed: number, segment: number): number {
  return (
    HEAD_TURN_MIN_SECONDS +
    (HEAD_TURN_MAX_SECONDS - HEAD_TURN_MIN_SECONDS) *
      unitRandom(randomSeed, 1000 + segment)
  );
}

/** Head yaw target for segment `segment`: a third of the holds face
 * straight ahead again so citizens do not stare perpetually sideways. */
function segmentTarget(randomSeed: number, segment: number): number {
  const draw = unitRandom(randomSeed, 2000 + segment);
  if (draw < 0.34) {
    return 0;
  }
  return draw < 0.67 ? HEAD_TURN_AMPLITUDE : -HEAD_TURN_AMPLITUDE;
}

/** Smoothstep ease used while blending the head between targets. */
function ease(progress: number): number {
  const clamped = Math.min(Math.max(progress, 0), 1);
  return clamped * clamped * (3 - 2 * clamped);
}

/**
 * Advances one citizen's idle choreography to simulated time `simTime`
 * (seconds) and returns the pose to draw.
 *
 * While the citizen is moving or poses are switched off (reduced motion),
 * the neutral pose is returned and the head schedule is resynchronised to
 * the current time so re-enabling motion never snaps through stale holds.
 * With a constant `simTime` (paused simulation) the output is constant.
 */
export function advanceCitizenIdle(
  state: CitizenIdleState,
  randomSeed: number,
  simTime: number,
  options: { readonly moving: boolean; readonly animatePoses: boolean }
): CitizenIdlePose {
  if (!options.animatePoses || options.moving) {
    // Resync the head schedule to now so a later resumption starts a fresh
    // hold instead of replaying expired ones.
    state.segmentStart = simTime;
    state.from = 0;
    state.target = 0;
    return NEUTRAL_IDLE;
  }

  const torsoRoll =
    WEIGHT_SHIFT_AMPLITUDE *
    Math.sin(
      (TWO_PI * simTime) / WEIGHT_SHIFT_PERIOD_SECONDS + state.rollOffset
    );

  // Walk the segment schedule forward to the segment containing simTime.
  // Time is monotonic within a world, so this amortises to one step per
  // hold; a backwards jump restarts the schedule from segment zero.
  if (simTime < state.segmentStart) {
    state.segment = 0;
    state.segmentStart = simTime;
    state.from = 0;
    state.target = 0;
  }
  while (
    simTime >=
    state.segmentStart + segmentDuration(randomSeed, state.segment)
  ) {
    state.from = state.target;
    state.segment += 1;
    state.segmentStart += segmentDuration(randomSeed, state.segment - 1);
    state.target = segmentTarget(randomSeed, state.segment);
  }

  const headYaw =
    state.from +
    (state.target - state.from) *
      ease((simTime - state.segmentStart) / HEAD_TURN_BLEND_SECONDS);

  return { torsoRoll, headYaw };
}
