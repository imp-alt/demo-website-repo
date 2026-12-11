import * as THREE from "three";
import type { OverlayEntity, OverlayLayer, OverlaySystemId } from "./types.js";
import { writeStressColor } from "./types.js";

/**
 * Writes one entity's instance transform into `out`. A writer parks a
 * degenerate marker by leaving `out` as a zero-scale matrix; the base
 * layer never culls or reorders entities itself.
 */
export type InstanceTransformWriter = (
  entity: OverlayEntity,
  out: THREE.Matrix4
) => void;

export interface TintedInstanceLayerOptions {
  /** Geometry every instance shares; the layer owns and disposes it. */
  readonly geometry: THREE.BufferGeometry;
  /** Per-instance material opacity; depth writes stay off. */
  readonly opacity: number;
  /**
   * When true the instances draw over scene geometry instead of being
   * occluded by it. Point-style markers set this: a marker parked over a
   * building must stay visible whether it floats under a roof peak or
   * between taller neighbours.
   */
  readonly ignoreDepth?: boolean;
  /** Computes each instance transform from its entity. */
  readonly writeTransform: InstanceTransformWriter;
}

/** True when an entity anchor carries finite coordinates. */
function hasFinitePosition(position: OverlayEntity["position"]): boolean {
  return (
    Number.isFinite(position.x) &&
    Number.isFinite(position.y) &&
    Number.isFinite(position.z)
  );
}

const markerPosition = new THREE.Vector3();
const markerQuaternion = new THREE.Quaternion();
const markerScale = new THREE.Vector3(1, 1, 1);

/**
 * A transform writer placing a unit-scale marker `height` world units
 * above each entity's anchor — the vocabulary of the point-style
 * overlay layers (waste, economy, utilities).
 */
export function floatingMarkerTransform(
  height: number
): InstanceTransformWriter {
  return (entity, out) => {
    markerPosition.set(
      entity.position.x,
      entity.position.y + height,
      entity.position.z
    );
    out.compose(markerPosition, markerQuaternion, markerScale);
  };
}

/**
 * The shared engine behind every overlay layer: one instanced mesh of
 * translucent markers, per-instance colour from the stress ramp, and a
 * group whose visibility toggles the whole layer.
 *
 * Instances follow snapshot order. Growing the snapshot allocates a
 * larger mesh once; shrinking only lowers the drawn count, so steady
 * refreshes cost no GPU reallocation. Markers with non-finite anchors
 * park at zero scale rather than vanishing silently — the slot stays
 * allocated and simply draws nothing.
 */
export class TintedInstanceLayer implements OverlayLayer {
  readonly systemId: OverlaySystemId;

  private readonly scene: THREE.Scene;
  private readonly group: THREE.Group;
  private readonly options: TintedInstanceLayerOptions;
  private readonly material: THREE.MeshBasicMaterial;
  private mesh: THREE.InstancedMesh | null = null;
  private entities: readonly OverlayEntity[] = [];
  private visible = false;

  constructor(
    scene: THREE.Scene,
    systemId: OverlaySystemId,
    options: TintedInstanceLayerOptions
  ) {
    this.scene = scene;
    this.systemId = systemId;
    this.options = options;
    this.group = new THREE.Group();
    this.group.name = `overlay:${systemId}`;
    // Overlays start hidden: they appear only when the user enables them.
    this.group.visible = false;
    this.material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: options.opacity,
      depthWrite: false,
      depthTest: options.ignoreDepth === true ? false : true,
    });
    // Every layer owns its instanced mesh from construction, empty until
    // the first snapshot arrives, so toggling never depends on marker timing.
    this.ensureMesh();
    scene.add(this.group);
  }

  setMarkers(entities: readonly OverlayEntity[]): void {
    this.entities = entities;
    this.ensureMesh();
    this.writeInstances();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.group.visible = visible;
  }

  isVisible(): boolean {
    return this.visible;
  }

  dispose(): void {
    this.scene.remove(this.group);
    if (this.mesh !== null) {
      this.group.remove(this.mesh);
      this.mesh.dispose();
      this.mesh = null;
    }
    this.options.geometry.dispose();
    this.material.dispose();
  }

  /** Allocates or enlarges the instanced mesh to hold the snapshot. */
  private ensureMesh(): void {
    const needed = this.entities.length;
    if (this.mesh !== null && this.mesh.instanceMatrix.count >= needed) {
      this.mesh.count = needed;
      return;
    }
    if (this.mesh !== null) {
      this.group.remove(this.mesh);
      this.mesh.dispose();
    }
    const mesh = new THREE.InstancedMesh(
      this.options.geometry,
      this.material,
      Math.max(needed, 1)
    );
    // Instance transforms span the whole city; the geometry bounding
    // sphere would cull the layer wrongly, so frustum checks are off.
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    mesh.count = needed;
    this.group.add(mesh);
    this.mesh = mesh;
  }

  private writeInstances(): void {
    const mesh = this.mesh;
    if (mesh === null) {
      return;
    }
    const color = new THREE.Color();
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < this.entities.length; i += 1) {
      const entity = this.entities[i];
      if (!hasFinitePosition(entity.position)) {
        matrix.makeScale(0, 0, 0);
      } else {
        this.options.writeTransform(entity, matrix);
      }
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, writeStressColor(entity.value, color));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor !== null) {
      mesh.instanceColor.needsUpdate = true;
    }
  }
}
