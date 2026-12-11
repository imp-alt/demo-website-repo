import * as THREE from "three";
import {
  floatingMarkerTransform,
  TintedInstanceLayer,
} from "./tinted-layer.js";

/** Height above a building where the marker floats. */
const MARKER_HEIGHT = 2.6;
/** Marker radius: small enough to stay unobtrusive over buildings. */
const MARKER_RADIUS = 0.55;
/** Translucency keeps streets and roofs readable underneath. */
const MARKER_OPACITY = 0.7;

/**
 * The waste overlay: one floating marker per registered waste container,
 * coloured by how full its ledger is (contents ÷ capacity). Empty
 * containers read calm green; a saturated bin reads alert red.
 */
export function createWasteOverlayLayer(
  scene: THREE.Scene
): TintedInstanceLayer {
  return new TintedInstanceLayer(scene, "waste", {
    geometry: new THREE.SphereGeometry(MARKER_RADIUS, 12, 8),
    opacity: MARKER_OPACITY,
    writeTransform: floatingMarkerTransform(MARKER_HEIGHT),
  });
}
