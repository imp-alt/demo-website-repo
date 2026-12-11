import * as THREE from "three";
import type { OverlayEntity } from "./types.js";
import { TintedInstanceLayer } from "./tinted-layer.js";

/** Tint plane height: above the ground, below street-level detail. */
const TINT_Y_OFFSET = 0.12;
/** Fallback footprint for an entity that carries none. */
const FALLBACK_FOOTPRINT = 8;

const scratchPosition = new THREE.Vector3();
const scratchQuaternion = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();

/**
 * Writes one horizontal tint plane scaled to the entity's footprint.
 * An entity without a usable footprint parks at zero scale.
 */
function writeTintPlane(entity: OverlayEntity, out: THREE.Matrix4): void {
  const footprint = entity.footprint;
  const width = footprint?.width ?? FALLBACK_FOOTPRINT;
  const depth = footprint?.depth ?? FALLBACK_FOOTPRINT;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(depth) ||
    width <= 0 ||
    depth <= 0
  ) {
    out.makeScale(0, 0, 0);
    return;
  }
  scratchPosition.set(
    entity.position.x,
    entity.position.y + TINT_Y_OFFSET,
    entity.position.z
  );
  // The unit plane arrives rotated flat; only uniform-free scaling remains.
  scratchQuaternion.identity();
  scratchScale.set(width, 1, depth);
  out.compose(scratchPosition, scratchQuaternion, scratchScale);
}

const planeGeometry = () => {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
};

/**
 * The cleanliness overlay: one very translucent tint plane per district,
 * scaled to the district's bounds and coloured by stress — a fully clean
 * district reads faint green, one buried in its own waste reads reddish.
 * Low opacity keeps roads, buildings, and citizens fully readable
 * underneath the wash.
 */
export function createCleanlinessOverlayLayer(
  scene: THREE.Scene
): TintedInstanceLayer {
  return new TintedInstanceLayer(scene, "cleanliness", {
    geometry: planeGeometry(),
    opacity: 0.16,
    writeTransform: writeTintPlane,
  });
}
