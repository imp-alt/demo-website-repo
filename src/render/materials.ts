import * as THREE from "three";
import {
  BUILDING_WALL,
  BUILDING_ROOF,
  ROAD_SURFACE,
  VEGETATION_FOLIAGE,
  VEGETATION_TRUNK,
  GROUND_GRASS,
  ACCENT_WINDOW,
  ACCENT_SIGN,
  ACCENT_LIGHT,
  BUILDING_WALL_ROUGHNESS,
  BUILDING_WALL_METALNESS,
  BUILDING_ROOF_ROUGHNESS,
  BUILDING_ROOF_METALNESS,
  ROAD_ROUGHNESS,
  ROAD_METALNESS,
  VEGETATION_ROUGHNESS,
  VEGETATION_METALNESS,
  GROUND_ROUGHNESS,
  GROUND_METALNESS,
  ACCENT_ROUGHNESS,
  ACCENT_METALNESS,
} from "./palette.js";

/**
 * Reusable Three.js materials for the low-poly diorama aesthetic.
 *
 * All materials use MeshStandardMaterial with palette tokens and
 * appropriate roughness/metalness values. These are shared across
 * all building/asset cards (M1.7–M1.19) to ensure visual cohesion.
 */

/** Building wall material — warm cream, matte. */
export const buildingMaterial = new THREE.MeshStandardMaterial({
  color: BUILDING_WALL,
  roughness: BUILDING_WALL_ROUGHNESS,
  metalness: BUILDING_WALL_METALNESS,
});

/** Roof material — terracotta, matte clay. */
export const roofMaterial = new THREE.MeshStandardMaterial({
  color: BUILDING_ROOF,
  roughness: BUILDING_ROOF_ROUGHNESS,
  metalness: BUILDING_ROOF_METALNESS,
});

/** Road surface material — muted warm asphalt. */
export const roadMaterial = new THREE.MeshStandardMaterial({
  color: ROAD_SURFACE,
  roughness: ROAD_ROUGHNESS,
  metalness: ROAD_METALNESS,
});

/** Vegetation foliage material — fresh green, organic. */
export const vegetationMaterial = new THREE.MeshStandardMaterial({
  color: VEGETATION_FOLIAGE,
  roughness: VEGETATION_ROUGHNESS,
  metalness: VEGETATION_METALNESS,
});

/** Tree trunk / wood material — dark warm brown. */
export const trunkMaterial = new THREE.MeshStandardMaterial({
  color: VEGETATION_TRUNK,
  roughness: VEGETATION_ROUGHNESS,
  metalness: VEGETATION_METALNESS,
});

/** Ground material — soft grass green. */
export const groundMaterial = new THREE.MeshStandardMaterial({
  color: GROUND_GRASS,
  roughness: GROUND_ROUGHNESS,
  metalness: GROUND_METALNESS,
});

/** Window / glass accent material — bright blue, slightly glossy.
 * Emissive glow (ACCENT_LIGHT) is driven from zero intensity by the
 * day/night system so windows light up at night. */
export const windowMaterial = new THREE.MeshStandardMaterial({
  color: ACCENT_WINDOW,
  emissive: ACCENT_LIGHT,
  emissiveIntensity: 0,
  roughness: ACCENT_ROUGHNESS,
  metalness: ACCENT_METALNESS,
});

/** Signage accent material — warm yellow. */
export const signMaterial = new THREE.MeshStandardMaterial({
  color: ACCENT_SIGN,
  roughness: ACCENT_ROUGHNESS,
  metalness: ACCENT_METALNESS,
});
