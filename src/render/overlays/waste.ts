import * as THREE from "three";
import {
  floatingMarkerTransform,
  TintedInstanceLayer,
} from "./tinted-layer.js";

/** Height above the anchor where the marker floats, clear of house roofs. */
const MARKER_HEIGHT = 3.6;
/**
 * Marker radius: big enough to read at the whole-city camera distance,
 * small enough to stay unobtrusive between neighbours.
 */
const MARKER_RADIUS = 1.1;
/** Translucency keeps streets and roofs readable underneath. */
const MARKER_OPACITY = 0.85;

/**
 * The waste overlay: one floating marker per registered waste container,
 * coloured by how full its ledger is (contents ÷ capacity). Empty
 * containers read calm green; a saturated bin reads alert red.
 *
 * Markers draw over scene geometry (no depth test): a container sitting
 * beside taller neighbours must stay visible from any camera angle.
 */
export function createWasteOverlayLayer(
  scene: THREE.Scene
): TintedInstanceLayer {
  return new TintedInstanceLayer(scene, "waste", {
    geometry: new THREE.SphereGeometry(MARKER_RADIUS, 16, 12),
    opacity: MARKER_OPACITY,
    ignoreDepth: true,
    writeTransform: floatingMarkerTransform(MARKER_HEIGHT),
  });
}
