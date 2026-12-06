import * as THREE from "three";

/** Placeholder colors until M1.1 palette is merged. */
const ASPHALT_COLOR = 0x333333;
const PAVEMENT_COLOR = 0x999999;
const INTERSECTION_COLOR = 0x3d3d3d;
const CROSSING_STRIPE_COLOR = 0xffffff;

/** Creates the asphalt material for road surfaces. */
export function createAsphaltMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: ASPHALT_COLOR,
    roughness: 0.9,
    metalness: 0.0,
  });
}

/** Creates the pavement (concrete) material for sidewalks. */
export function createPavementMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: PAVEMENT_COLOR,
    roughness: 0.8,
    metalness: 0.0,
  });
}

/** Creates the intersection material (slightly different grey). */
export function createIntersectionMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: INTERSECTION_COLOR,
    roughness: 0.85,
    metalness: 0.0,
  });
}

/** Creates the white stripe material for pedestrian crossings. */
export function createCrossingMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: CROSSING_STRIPE_COLOR,
    roughness: 0.6,
    metalness: 0.0,
  });
}
