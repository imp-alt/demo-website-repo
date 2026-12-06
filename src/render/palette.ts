/**
 * Color palette tokens for the low-poly diorama aesthetic.
 *
 * All colours are warm and saturated. No pure greys or desaturated neutrals
 * are permitted for primary surfaces. Assets must reference these tokens,
 * never raw hex values.
 */

// ---------------------------------------------------------------------------
// Primary colours
// ---------------------------------------------------------------------------

/** Warm cream for building walls. */
export const BUILDING_WALL = 0xf5e6c8;

/** Terracotta / warm red for building roofs. */
export const BUILDING_ROOF = 0xc85a3a;

/** Muted warm asphalt for road surfaces. */
export const ROAD_SURFACE = 0x6b6560;

/** Fresh green for vegetation foliage. */
export const VEGETATION_FOLIAGE = 0x5daa4e;

/** Dark warm brown for tree trunks and wood elements. */
export const VEGETATION_TRUNK = 0x6b4c3b;

/** Soft grass green for ground planes. */
export const GROUND_GRASS = 0x7ec872;

// ---------------------------------------------------------------------------
// Accent colours
// ---------------------------------------------------------------------------

/** Bright blue for windows and glass accents. */
export const ACCENT_WINDOW = 0x6ec4e8;

/** Warm yellow for signage and light sources. */
export const ACCENT_SIGN = 0xf0c840;

/** Warm white for light glow effects. */
export const ACCENT_LIGHT = 0xfff4e0;

/** Medical red for facility emblems and care accents. */
export const ACCENT_MEDICAL = 0xd0453c;

// ---------------------------------------------------------------------------
// Material properties
// ---------------------------------------------------------------------------

/** Roughness for building walls (matte, slightly textured). */
export const BUILDING_WALL_ROUGHNESS = 0.85;

/** Metalness for building walls (non-metallic). */
export const BUILDING_WALL_METALNESS = 0.0;

/** Roughness for roofs (matte clay/tile). */
export const BUILDING_ROOF_ROUGHNESS = 0.9;

/** Metalness for roofs (non-metallic). */
export const BUILDING_ROOF_METALNESS = 0.0;

/** Roughness for road surfaces (slightly smoother asphalt). */
export const ROAD_ROUGHNESS = 0.75;

/** Metalness for road surfaces (non-metallic). */
export const ROAD_METALNESS = 0.0;

/** Roughness for vegetation (organic, matte). */
export const VEGETATION_ROUGHNESS = 0.8;

/** Metalness for vegetation (non-metallic). */
export const VEGETATION_METALNESS = 0.0;

/** Roughness for ground (soft grass). */
export const GROUND_ROUGHNESS = 0.9;

/** Metalness for ground (non-metallic). */
export const GROUND_METALNESS = 0.0;

/** Roughness for accent/window surfaces (slightly glossy glass). */
export const ACCENT_ROUGHNESS = 0.3;

/** Metalness for accent surfaces (slightly metallic for glass). */
export const ACCENT_METALNESS = 0.1;
