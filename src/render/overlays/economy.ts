import * as THREE from "three";
import {
  floatingMarkerTransform,
  TintedInstanceLayer,
} from "./tinted-layer.js";

/**
 * Height above a building where the marker floats; higher than the waste
 * layer's so two point overlays stay distinguishable when both are on.
 */
const MARKER_HEIGHT = 3.4;
/** Marker radius, slightly smaller than the waste layer's. */
const MARKER_RADIUS = 0.5;
/** Translucency keeps streets and roofs readable underneath. */
const MARKER_OPACITY = 0.7;

/**
 * The economy overlay: one floating marker per residential building,
 * coloured by the share of its residents without work. A fully employed
 * house reads calm green; one whose residents are all jobless reads
 * alert red.
 */
export function createEconomyOverlayLayer(
  scene: THREE.Scene
): TintedInstanceLayer {
  return new TintedInstanceLayer(scene, "economy", {
    geometry: new THREE.SphereGeometry(MARKER_RADIUS, 12, 8),
    opacity: MARKER_OPACITY,
    writeTransform: floatingMarkerTransform(MARKER_HEIGHT),
  });
}
