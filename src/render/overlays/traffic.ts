import * as THREE from "three";
import type { OverlayEntity } from "./types.js";
import { TintedInstanceLayer } from "./tinted-layer.js";

/** Ribbon width over the road: a readable stripe, not a repaint. */
const RIBBON_WIDTH = 1.4;
/** Floats above the road surface (top ≈ 0.06) and below vehicle bodies. */
const RIBBON_Y_OFFSET = 0.09;

const scratchPosition = new THREE.Vector3();
const scratchQuaternion = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();
const scratchEuler = new THREE.Euler();

/** True when both endpoints carry finite coordinates. */
function hasFiniteSpan(entity: OverlayEntity): boolean {
  return entity.end !== undefined && Number.isFinite(entity.end.x);
}

/**
 * Writes one ribbon instance stretching from `position` to `end`, laid
 * flat over the road like the street meshes in src/world/roads.ts. A
 * degenerate or missing span parks at zero scale.
 */
function writeRibbon(entity: OverlayEntity, out: THREE.Matrix4): void {
  if (!hasFiniteSpan(entity)) {
    out.makeScale(0, 0, 0);
    return;
  }
  const from = entity.position;
  const to = entity.end!;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.sqrt(dx * dx + dz * dz);
  if (!Number.isFinite(length) || length < 0.001) {
    out.makeScale(0, 0, 0);
    return;
  }
  scratchPosition.set(
    (from.x + to.x) / 2,
    from.y + RIBBON_Y_OFFSET,
    (from.z + to.z) / 2
  );
  // Same yaw convention as the road meshes: atan2(dx, dz).
  scratchEuler.set(0, Math.atan2(dx, dz), 0);
  scratchQuaternion.setFromEuler(scratchEuler);
  scratchScale.set(RIBBON_WIDTH, 1, length);
  out.compose(scratchPosition, scratchQuaternion, scratchScale);
}

/**
 * The traffic overlay: one translucent ribbon per observed road segment,
 * coloured by congestion — calm green under free flow, alert red toward
 * gridlock. Rush-hour demand is already folded into the congestion the
 * traffic system reports, so commute peaks read heavier automatically.
 */
export function createTrafficOverlayLayer(
  scene: THREE.Scene
): TintedInstanceLayer {
  return new TintedInstanceLayer(scene, "traffic", {
    geometry: new THREE.BoxGeometry(1, 0.04, 1),
    opacity: 0.55,
    writeTransform: writeRibbon,
  });
}
