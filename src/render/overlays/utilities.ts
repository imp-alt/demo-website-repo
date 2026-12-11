import * as THREE from "three";
import {
  floatingMarkerTransform,
  TintedInstanceLayer,
} from "./tinted-layer.js";

/**
 * Height above the anchor where the marker floats; higher than the waste
 * and economy markers so three point overlays stack legibly.
 */
const MARKER_HEIGHT = 6.8;
/** Marker radius, the smallest of the point-style layers. */
const MARKER_RADIUS = 0.9;
/** Translucency keeps streets and roofs readable underneath. */
const MARKER_OPACITY = 0.85;

/**
 * The utilities overlay: one floating marker per registered building,
 * calm while the network supplies every demand, alert red whenever the
 * latest advance left any electricity or water unmet.
 *
 * Markers draw over scene geometry (no depth test): a supply fault must
 * read clearly even when the affected building hides behind a taller one.
 */
export function createUtilitiesOverlayLayer(
  scene: THREE.Scene
): TintedInstanceLayer {
  return new TintedInstanceLayer(scene, "utilities", {
    geometry: new THREE.SphereGeometry(MARKER_RADIUS, 16, 12),
    opacity: MARKER_OPACITY,
    ignoreDepth: true,
    writeTransform: floatingMarkerTransform(MARKER_HEIGHT),
  });
}
