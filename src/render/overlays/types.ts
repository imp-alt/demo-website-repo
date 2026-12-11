import * as THREE from "three";
import type { Position } from "../../core/types/index.js";

/** The simulation systems an overlay layer can visualize. */
export type OverlaySystemId =
  "waste" | "traffic" | "cleanliness" | "economy" | "utilities";

/** Every overlay system, in panel display order. */
export const OVERLAY_SYSTEM_IDS: readonly OverlaySystemId[] = [
  "waste",
  "traffic",
  "cleanliness",
  "economy",
  "utilities",
];

/** Human-readable names for the toggle panel, keyed by system id. */
export const OVERLAY_SYSTEM_LABELS: Readonly<Record<OverlaySystemId, string>> =
  {
    waste: "Waste",
    traffic: "Traffic",
    cleanliness: "Cleanliness",
    economy: "Economy",
    utilities: "Utilities",
  };

/**
 * One entity's metric reading for an overlay layer.
 *
 * `value` is a normalized stress in [0, 1] — 0 is calm (an empty bin,
 * free-flowing traffic, a fully powered building), 1 is fully stressed.
 * Values outside the range clamp; non-finite values read as 0 so a
 * broken snapshot can never paint the city red.
 */
export interface OverlayEntity {
  /** Stable entity identity (building, district, or road segment id). */
  readonly id: string;

  /** World-space anchor for the marker. */
  readonly position: Position;

  /**
   * Second endpoint of the reading; span layers (traffic) stretch a
   * ribbon between `position` and `end`. Point layers ignore it.
   */
  readonly end?: Position;

  /** Horizontal extent of the reading; area layers (cleanliness) scale
   * their tint plane to this footprint. Ignored elsewhere. */
  readonly footprint?: {
    readonly width: number;
    readonly depth: number;
  };

  /** Normalized metric value; see {@link OverlayEntity}. */
  readonly value: number;
}

/**
 * A visual overlay layer over one simulation system.
 *
 * Layers are pure renderers: they receive marker snapshots and draw
 * them, owning no simulation state. A layer starts hidden — overlays
 * only appear when the user enables them.
 */
export interface OverlayLayer {
  /** The simulation system this layer visualizes. */
  readonly systemId: OverlaySystemId;

  /** Show or hide every scene object the layer owns. */
  setVisible(visible: boolean): void;

  /** Whether the layer currently shows its objects. */
  isVisible(): boolean;

  /**
   * Replace the layer's markers with `entities`. Identity-stable sets
   * reuse their instances; a changed count reallocates. Invalid
   * entities (non-finite positions) park invisibly instead of throwing.
   */
  setMarkers(entities: readonly OverlayEntity[]): void;

  /** Remove the layer's scene objects and release GPU resources. */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Stress colour ramp
// ---------------------------------------------------------------------------
// Data-visualization vocabulary, distinct from the art-direction palette:
// overlays encode metric severity, so the ramp runs calm green through
// amber to alert red. Colours are chosen for legibility against the warm
// city palette and kept translucent by the layers that apply them.

/** Calm end of the ramp: the hue of an empty bin or free-flowing road. */
export const STRESS_COLOR_CALM = 0x4caf50;

/** Middle of the ramp: noticeable but not yet alarming. */
export const STRESS_COLOR_MID = 0xffc107;

/** Alert end of the ramp: full bins, gridlock, unmet demand. */
export const STRESS_COLOR_ALERT = 0xe53935;

const RAMP_HALF = 0.5;
const calm = new THREE.Color(STRESS_COLOR_CALM);
const mid = new THREE.Color(STRESS_COLOR_MID);
const alert = new THREE.Color(STRESS_COLOR_ALERT);

/**
 * Writes the ramp colour for `value` into `target` and returns it.
 * The result interpolates calm→mid over [0, 0.5] and mid→alert over
 * (0.5, 1]; out-of-range values clamp.
 */
export function writeStressColor(
  value: number,
  target: THREE.Color
): THREE.Color {
  const v = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  if (v <= RAMP_HALF) {
    return target.lerpColors(calm, mid, v / RAMP_HALF);
  }
  return target.lerpColors(mid, alert, (v - RAMP_HALF) / (1 - RAMP_HALF));
}
