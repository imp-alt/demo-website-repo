import * as THREE from "three";
import {
  floatingMarkerTransform,
  TintedInstanceLayer,
} from "./tinted-layer.js";

/**
 * Height above the anchor where the marker floats; higher than the waste
 * layer's so two point overlays stay distinguishable when both are on.
 */
const MARKER_HEIGHT = 5.2;
/** Marker radius, slightly smaller than the waste layer's. */
const MARKER_RADIUS = 1.0;
/** Translucency keeps streets and roofs readable underneath. */
const MARKER_OPACITY = 0.85;

/**
 * The economy overlay: one floating marker per residential building,
 * coloured by the share of its residents without work. A fully employed
 * house reads calm green; one whose residents are all jobless reads
 * alert red.
 *
 * Markers draw over scene geometry (no depth test): house markers must
 * stay visible among taller neighbours and from street level alike.
 */
export function createEconomyOverlayLayer(
  scene: THREE.Scene
): TintedInstanceLayer {
  return new TintedInstanceLayer(scene, "economy", {
    geometry: new THREE.SphereGeometry(MARKER_RADIUS, 16, 12),
    opacity: MARKER_OPACITY,
    ignoreDepth: true,
    writeTransform: floatingMarkerTransform(MARKER_HEIGHT),
  });
}
