import * as THREE from "three";
import type { Position } from "../../core/types/index.js";

/** Slots reserved up front per batch; growth doubles the reservation. */
const DEFAULT_CAPACITY = 16;

/**
 * One InstancedMesh drawing many entities that share a geometry.
 *
 * Live entities occupy dense slots `[0, liveCount)` so removing an entity
 * swaps the last live slot into the hole and shrinks the draw range: freed
 * slots are reused by later additions instead of reallocated mesh objects,
 * and the GPU never draws dead instances. When additions outrun the
 * reservation the batch grows by doubling capacity; growth replaces `mesh`,
 * so scene owners pass `onGrow` to re-attach the replacement — the previous
 * mesh must not be rendered again after it.
 *
 * Visibility contract: `mesh.frustumCulled` is false because instance
 * transforms span far beyond the shared geometry's bounding sphere, and
 * per-mesh culling would drop the whole batch while part of it is still on
 * screen. Per-entity visibility belongs to FrustumCuller and LOD selection.
 *
 * Colour contract: setting any colour allocates one colour buffer for the
 * whole capacity, white-filled — untouched slots keep the shared material's
 * own colour rather than going black.
 */
export class InstancedEntityBatch {
  private currentMesh: THREE.InstancedMesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.Material;
  private readonly onGrow: ((mesh: THREE.InstancedMesh) => void) | null;
  private live = 0;
  private readonly slotById = new Map<string, number>();
  private readonly idBySlot: string[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly swapMatrix = new THREE.Matrix4();
  private readonly swapColor = new THREE.Color();
  private readonly hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    options: {
      readonly capacity?: number;
      readonly onGrow?: (mesh: THREE.InstancedMesh) => void;
    } = {}
  ) {
    const capacity = options.capacity ?? DEFAULT_CAPACITY;
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(
        `batch capacity must be a positive integer, got ${capacity}`
      );
    }
    this.geometry = geometry;
    this.material = material;
    this.onGrow = options.onGrow ?? null;
    this.currentMesh = this.createMesh(capacity);
  }

  /** The InstancedMesh to add to the scene; re-read after `onGrow` fires. */
  get mesh(): THREE.InstancedMesh {
    return this.currentMesh;
  }

  /** Number of live entities; also the number of instances drawn. */
  get liveCount(): number {
    return this.live;
  }

  /** Instances the current mesh can hold before the next growth. */
  get capacity(): number {
    return this.currentMesh.instanceMatrix.count;
  }

  /** True when an entity currently holds a slot. */
  has(id: string): boolean {
    return this.slotById.has(id);
  }

  /** The dense slot an entity occupies; undefined when not added. */
  slotOf(id: string): number | undefined {
    return this.slotById.get(id);
  }

  /**
   * Reserves a slot for `id`. A fresh slot starts hidden (zero scale) until
   * its transform is placed, so an added entity never flashes at the origin
   * for a frame. Adding a duplicate id is refused; growth happens as needed.
   */
  add(id: string, color?: THREE.Color): void {
    if (this.slotById.has(id)) {
      throw new Error(`entity "${id}" is already in the batch`);
    }
    if (this.live >= this.capacity) {
      this.grow();
    }
    const slot = this.live;
    this.live += 1;
    this.idBySlot[slot] = id;
    this.slotById.set(id, slot);
    this.currentMesh.setMatrixAt(slot, this.hiddenMatrix);
    if (color !== undefined) {
      this.currentMesh.setColorAt(slot, color);
    }
    this.currentMesh.count = this.live;
    this.currentMesh.instanceMatrix.needsUpdate = true;
    if (this.currentMesh.instanceColor !== null) {
      this.currentMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Places `id` at `position`, optionally rotated around Y (and leaned
   * forward around local X) and uniformly scaled. Refuses unknown ids so a
   * missed `add` surfaces immediately.
   */
  place(
    id: string,
    position: Position,
    options: {
      readonly rotationY?: number;
      readonly rotationX?: number;
      readonly scale?: number;
    } = {}
  ): void {
    const slot = this.requireSlot(id);
    this.dummy.position.set(position.x, position.y, position.z);
    this.dummy.rotation.set(options.rotationX ?? 0, options.rotationY ?? 0, 0);
    this.dummy.scale.setScalar(options.scale ?? 1);
    this.dummy.updateMatrix();
    this.currentMesh.setMatrixAt(slot, this.dummy.matrix);
    this.currentMesh.instanceMatrix.needsUpdate = true;
  }

  /** Writes a raw matrix into `id`'s slot. */
  setMatrix(id: string, matrix: THREE.Matrix4): void {
    const slot = this.requireSlot(id);
    this.currentMesh.setMatrixAt(slot, matrix);
    this.currentMesh.instanceMatrix.needsUpdate = true;
  }

  /** Reads `id`'s matrix, or null when the entity is not in the batch. */
  getMatrix(id: string): THREE.Matrix4 | null {
    const slot = this.slotById.get(id);
    if (slot === undefined) {
      return null;
    }
    const matrix = new THREE.Matrix4();
    this.currentMesh.getMatrixAt(slot, matrix);
    return matrix;
  }

  /** Sets the per-instance colour of `id`. */
  setColor(id: string, color: THREE.Color): void {
    const slot = this.requireSlot(id);
    this.currentMesh.setColorAt(slot, color);
    if (this.currentMesh.instanceColor !== null) {
      this.currentMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Frees `id`'s slot by moving the last live entity into the hole; returns
   * false when the entity is not in the batch. Removing everything this way
   * keeps live slots dense without reallocating anything.
   */
  remove(id: string): boolean {
    const slot = this.slotById.get(id);
    if (slot === undefined) {
      return false;
    }
    const last = this.live - 1;
    if (slot !== last) {
      // Move the last live entity into the hole so slots stay dense.
      const movedId = this.idBySlot[last];
      this.currentMesh.getMatrixAt(last, this.swapMatrix);
      this.currentMesh.setMatrixAt(slot, this.swapMatrix);
      if (this.currentMesh.instanceColor !== null) {
        this.currentMesh.getColorAt(last, this.swapColor);
        this.currentMesh.setColorAt(slot, this.swapColor);
        this.currentMesh.instanceColor.needsUpdate = true;
      }
      this.idBySlot[slot] = movedId;
      this.slotById.set(movedId, slot);
    }
    this.idBySlot.pop();
    this.slotById.delete(id);
    this.live = last;
    this.currentMesh.count = this.live;
    this.currentMesh.instanceMatrix.needsUpdate = true;
    return true;
  }

  private createMesh(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(
      this.geometry,
      this.material,
      capacity
    );
    mesh.frustumCulled = false;
    mesh.count = 0;
    return mesh;
  }

  private requireSlot(id: string): number {
    const slot = this.slotById.get(id);
    if (slot === undefined) {
      throw new Error(`entity "${id}" is not in the batch`);
    }
    return slot;
  }

  private grow(): void {
    const next = Math.max(this.capacity * 2, this.live + 1);
    const previous = this.currentMesh;
    const grown = this.createMesh(next);
    for (let slot = 0; slot < this.live; slot++) {
      previous.getMatrixAt(slot, this.swapMatrix);
      grown.setMatrixAt(slot, this.swapMatrix);
      if (previous.instanceColor !== null) {
        // setColorAt allocates the colour buffer on first use.
        this.swapColor.fromBufferAttribute(previous.instanceColor, slot);
        grown.setColorAt(slot, this.swapColor);
      }
    }
    grown.count = this.live;
    grown.instanceMatrix.needsUpdate = true;
    if (grown.instanceColor !== null) {
      grown.instanceColor.needsUpdate = true;
    }
    this.currentMesh = grown;
    previous.dispose();
    if (this.onGrow !== null) {
      this.onGrow(grown);
    }
  }
}
