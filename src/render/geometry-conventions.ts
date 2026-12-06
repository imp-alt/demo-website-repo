/**
 * Geometry reuse rules for the low-poly diorama aesthetic.
 *
 * These conventions ensure that all building/asset cards (M1.7–M1.19)
 * follow a consistent approach to geometry creation, instancing, and LOD.
 */

/**
 * The "no indistinguishable gray cubes" rule, enforced as a typed constant.
 *
 * Every asset must be visually distinguishable from its neighbours. No mesh
 * may use a flat, untextured gray material as its primary surface. Every asset
 * must use at least two palette colours and have enough geometric detail to
 * communicate its type at a glance.
 */
export const NO_GRAY_CUBES_RULE =
  "Every asset must use at least two palette colours and have enough detail " +
  "(roof shape, window insets, material variation) to communicate its type. " +
  "No flat, untextured gray primary surfaces.";

/**
 * Geometry reuse guidelines.
 *
 * | Situation                              | Approach                          |
 * | -------------------------------------- | --------------------------------- |
 * | Identical assets (e.g. 50 same houses) | InstancedMesh                     |
 * | Same shape, different transforms        | Shared BufferGeometry + Mesh      |
 * | Unique one-off assets                   | Dedicated geometry per asset      |
 * | Repeated sub-parts (windows, doors)     | Shared geometry, multiple meshes  |
 *
 * When to instance:
 * - More than 10 identical assets in the scene.
 * - Assets share the same geometry AND material.
 * - Use THREE.InstancedMesh with per-instance transforms.
 *
 * When to reuse geometry (without instancing):
 * - Fewer than 10 identical assets.
 * - Assets may have different materials or slight variations.
 * - Create one BufferGeometry and assign it to multiple Mesh instances.
 *
 * LOD thresholds (distance from camera):
 * - LOD 0 (full detail): 0–50 units.
 * - LOD 1 (reduced): 50–150 units.
 * - LOD 2 (billboard / simplified): 150+ units.
 *
 * These thresholds are guidelines; adjust per asset complexity.
 */
export const GEOMETRY_REUSE_RULES = {
  instanceThreshold: 10,
  lod0MaxDistance: 50,
  lod1MaxDistance: 150,
} as const;
