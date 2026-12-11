import * as THREE from "three";
import type { Position } from "../../core/types/index.js";
import { ACCENT_SIGN } from "../palette.js";

/** Ring radii in local units; the marker scales to the target's footprint. */
const RING_INNER_RADIUS = 0.85;
const RING_OUTER_RADIUS = 1;

/** Lift above the entity's ground point so the ring never z-fights terrain. */
const MARKER_Y_OFFSET = 0.06;

/** Ring radius for a single citizen capsule. */
export const CITIZEN_MARKER_RADIUS = 0.9;

/** Ring radius covering a generated building footprint. */
export const BUILDING_MARKER_RADIUS = 7;

/**
 * The ground ring marking the selected entity.
 *
 * One static mesh, repositioned by {@link SelectionHighlight.sync} every
 * frame to the live position the caller supplies: no animation loop runs, so
 * the highlight satisfies prefers-reduced-motion without a media query.
 */
export class SelectionHighlight {
  private readonly marker: THREE.Mesh;
  private getPosition: (() => Position | null) | null = null;

  constructor(scene: THREE.Scene) {
    const geometry = new THREE.RingGeometry(
      RING_INNER_RADIUS,
      RING_OUTER_RADIUS,
      48
    );
    const material = new THREE.MeshBasicMaterial({
      color: ACCENT_SIGN,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.marker = new THREE.Mesh(geometry, material);
    this.marker.rotation.x = -Math.PI / 2; // Lay the ring flat on the ground.
    this.marker.visible = false;
    scene.add(this.marker);
  }

  /**
   * Marks the entity whose position `getPosition` reports each frame; a null
   * report (the entity vanished) hides the ring until the next selection.
   */
  show(getPosition: () => Position | null, radius: number): void {
    this.getPosition = getPosition;
    this.marker.scale.setScalar(radius);
    this.sync();
  }

  /** Hides the ring and stops tracking. */
  clear(): void {
    this.getPosition = null;
    this.marker.visible = false;
  }

  /** Repositions the ring to the tracked entity's current position. */
  sync(): void {
    if (this.getPosition === null) {
      this.marker.visible = false;
      return;
    }
    const position = this.getPosition();
    if (position === null) {
      this.marker.visible = false;
      return;
    }
    this.marker.position.set(
      position.x,
      position.y + MARKER_Y_OFFSET,
      position.z
    );
    this.marker.visible = true;
  }
}
