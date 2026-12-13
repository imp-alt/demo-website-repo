import type { Position } from "../../core/types/index.js";

/** Below this rendered displacement a vehicle counts as standing still. */
export const HEADING_MOVEMENT_EPSILON = 1e-3;

/**
 * Sampling distance for terrain gradients, in world units: half a terrain
 * cell, so central differences straddle the bilinear query surface instead
 * of reading one cell's slope.
 */
export const GROUND_SLOPE_SAMPLE_STEP = 1;

/** Steepest tilt a grounded entity may report, in radians (~20 degrees).
 * Clamping keeps steep-gradient samples from flipping facing or snapping a
 * mesh onto its side. */
export const GROUND_MAX_TILT = 0.35;

/**
 * Heading in radians for a vehicle that moved from `from` to `to`, or null
 * when the displacement is under {@link HEADING_MOVEMENT_EPSILON}.
 *
 * A null result tells the caller to hold the last heading: an arrived,
 * boarded, or pathless vehicle keeps facing where it stopped rather than
 * snapping anywhere. Local +Z is the facing axis, matching the yaw convention
 * three.js applies to mesh.rotation.y.
 */
export function headingYaw(from: Position, to: Position): number | null {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  if (Math.hypot(dx, dz) < HEADING_MOVEMENT_EPSILON) {
    return null;
  }
  return Math.atan2(dx, dz);
}

/** A render-side grounding pose: rest height plus surface-aligned tilt. */
export interface GroundedPose {
  /** World Y the mesh origin rests at; never derived from a sim position. */
  readonly y: number;
  /** `rotation.x` value under YXZ Euler order; negative pitches the nose up. */
  readonly pitch: number;
  /** `rotation.z` value under YXZ Euler order; banks the body across track. */
  readonly roll: number;
}

/**
 * Grounds one rendered entity on the terrain surface and aligns it with the
 * local surface tangent.
 *
 * Vertical datum invariant: the returned `y` is `bodyOffsetY + heightAt(x,z)`
 * and nothing else. Simulation positions carry terrain-lifted node elevations,
 * so adding the sim y on top of a fresh heightAt sample double-counts the
 * terrain and floats the mesh; the rendered Y therefore never reads it.
 * Because the sample is taken at the caller's (already interpolated) XZ every
 * frame, Y tracks the surface continuously between simulation ticks.
 *
 * Pitch and roll come from central differences of `heightAt` along and across
 * the facing direction, each clamped to +/-{@link GROUND_MAX_TILT}. A null
 * heading (no motion sample yet) grounds at the offset with zero tilt rather
 * than guessing an axis.
 */
export function groundToTerrain(
  position: Position,
  heightAt: (x: number, z: number) => number,
  bodyOffsetY: number,
  yaw: number | null
): GroundedPose {
  const y = bodyOffsetY + heightAt(position.x, position.z);
  if (yaw === null) {
    return { y, pitch: 0, roll: 0 };
  }
  // Local +Z is the facing axis: forward in world XZ is (sin yaw, cos yaw),
  // and local +X (the banking axis) maps to (cos yaw, -sin yaw).
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const step = GROUND_SLOPE_SAMPLE_STEP;
  const slopeForward =
    (heightAt(position.x + fx * step, position.z + fz * step) -
      heightAt(position.x - fx * step, position.z - fz * step)) /
    (2 * step);
  const slopeAcross =
    (heightAt(position.x + rx * step, position.z + rz * step) -
      heightAt(position.x - rx * step, position.z - rz * step)) /
    (2 * step);
  return {
    y,
    pitch: clampTilt(-Math.atan(slopeForward)),
    roll: clampTilt(Math.atan(slopeAcross)),
  };
}

function clampTilt(angle: number): number {
  if (angle > GROUND_MAX_TILT) return GROUND_MAX_TILT;
  if (angle < -GROUND_MAX_TILT) return -GROUND_MAX_TILT;
  return angle;
}
