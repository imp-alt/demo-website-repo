import * as THREE from "three";
import {
  floatingMarkerTransform,
  TintedInstanceLayer,
} from "./tinted-layer.js";

/**
 * Height above a building where the marker floats; higher than the waste
 * and economy markers so three point overlays stack legibly.
 */
const MARKER_HEIGHT = 4.2;
/** Marker radius, the smallest of the point-style layers. */
const MARKER_RADIUS = 0.45;
/** Translucency keeps streets and roofs readable underneath. */
const MARKER_OPACITY = 0.7;

/**
 * The utilities overlay: one floating marker per registered building,
 * calm while the network supplies every demand, alert red whenever the
 * latest advance left any electricity or water unmet.
 */
export function createUtilitiesOverlayLayer(
  scene: THREE.Scene
): TintedInstanceLayer {
  return new TintedInstanceLayer(scene, "utilities", {
    geometry: new THREE.SphereGeometry(MARKER_RADIUS, 12, 8),
    opacity: MARKER_OPACITY,
    writeTransform: floatingMarkerTransform(MARKER_HEIGHT),
  });
}
