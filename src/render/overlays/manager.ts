import * as THREE from "three";
import {
  OVERLAY_SYSTEM_IDS,
  type OverlayEntity,
  type OverlayLayer,
  type OverlaySystemId,
} from "./types.js";
import { createCleanlinessOverlayLayer } from "./cleanliness.js";
import { createEconomyOverlayLayer } from "./economy.js";
import { createTrafficOverlayLayer } from "./traffic.js";
import { createUtilitiesOverlayLayer } from "./utilities.js";
import { createWasteOverlayLayer } from "./waste.js";

/** Per-system marker snapshots, keyed by overlay id. */
export type OverlaySnapshots = Partial<
  Record<OverlaySystemId, readonly OverlayEntity[]>
>;

/**
 * Owns the five simulation overlay layers over a scene.
 *
 * The manager is the only thing that toggles layers and feeds them
 * snapshots; callers never touch layer internals. Every layer starts
 * hidden, so a freshly constructed manager adds nothing visible. Markers
 * supplied for a disabled layer are buffered on the layer and shown the
 * moment it is enabled — enabling never requires waiting for the next
 * snapshot.
 */
export class OverlayManager {
  private readonly layers = new Map<OverlaySystemId, OverlayLayer>();

  constructor(scene: THREE.Scene) {
    const layers: OverlayLayer[] = [
      createWasteOverlayLayer(scene),
      createTrafficOverlayLayer(scene),
      createCleanlinessOverlayLayer(scene),
      createEconomyOverlayLayer(scene),
      createUtilitiesOverlayLayer(scene),
    ];
    for (const layer of layers) {
      this.layers.set(layer.systemId, layer);
    }
  }

  /** Whether `systemId`'s layer currently shows its objects. */
  isEnabled(systemId: OverlaySystemId): boolean {
    return this.layers.get(systemId)?.isVisible() ?? false;
  }

  /**
   * Shows or hides one system's layer without touching any other.
   * Returns false for an unknown system id, changing nothing.
   */
  setEnabled(systemId: OverlaySystemId, enabled: boolean): boolean {
    const layer = this.layers.get(systemId);
    if (!layer) {
      return false;
    }
    layer.setVisible(enabled);
    return true;
  }

  /** Replaces one system's markers; ignored for unknown ids. */
  setMarkers(
    systemId: OverlaySystemId,
    entities: readonly OverlayEntity[]
  ): void {
    this.layers.get(systemId)?.setMarkers(entities);
  }

  /** Replaces the markers of every system present in `snapshots`. */
  setAllMarkers(snapshots: OverlaySnapshots): void {
    for (const systemId of OVERLAY_SYSTEM_IDS) {
      const entities = snapshots[systemId];
      if (entities !== undefined) {
        this.setMarkers(systemId, entities);
      }
    }
  }

  /** Removes every layer's scene objects and releases their resources. */
  dispose(): void {
    for (const layer of this.layers.values()) {
      layer.dispose();
    }
    this.layers.clear();
  }
}
