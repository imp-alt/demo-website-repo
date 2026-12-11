# Art Direction

## Target Aesthetic

The visual target is a **stylized diorama** — SimCity meets Cities: Skylines,
rendered in a warm, low-poly style. Every asset should feel like a hand-painted
miniature model: clean geometry, saturated colours, and soft lighting that
highlights form without photorealism.

## Palette

All colours are defined as tokens in `src/render/palette.ts`. The palette is
warm and saturated:

| Category   | Example tokens                          |
| ---------- | --------------------------------------- |
| Buildings  | warm cream walls, terracotta roofs      |
| Roads      | muted asphalt grey with warm undertone  |
| Vegetation | fresh green foliage, dark trunk brown   |
| Ground     | soft grass green                        |
| Accents    | bright signage colours, warm light glow |

No pure greys or desaturated neutrals are permitted for primary surfaces.

## The "No Gray Cubes" Rule

Every building and asset **must** be visually distinguishable from its
neighbours. Specifically:

1. No mesh may use a flat, untextured gray material as its primary surface.
2. Every asset must use at least two palette colours (e.g. walls + roof, or
   trunk + foliage) so that it reads as a designed object, not a placeholder.
3. Geometry must have enough detail (at minimum: distinct roof shape, window
   insets, or material variation) to communicate the asset type at a glance.

This rule is enforced by the shared materials (`src/render/materials.ts`) and
geometry conventions (`src/render/geometry-conventions.ts`).

## How the Rules Are Enforced

- **Palette tokens** (`palette.ts`) provide the single source of truth for
  colours. Assets must reference tokens, never raw hex values.
- **Shared materials** (`materials.ts`) are pre-configured with the correct
  roughness, metalness, and colour for each surface category. Using them
  guarantees visual cohesion.
- **Geometry conventions** (`geometry-conventions.ts`) define when to instance
  vs. reuse geometry, LOD thresholds, and restate the no-gray-cubes rule as a
  typed constant.
- **Reference asset** (`reference-asset.ts`) demonstrates the full pipeline:
  palette → material → geometry → scene placement. All future building and
  asset cards (M1.7–M1.19) should follow this pattern.

## Lighting

The scene uses:

- An **ambient light** (warm white, moderate intensity) to fill shadows.
- A **directional light** (warm white, stronger intensity) positioned above and
  to the side to cast soft shadows and highlight geometry edges.

This two-light setup carries the low-poly aesthetic; atmosphere supplies the
depth cues on top of it (see below).

## Atmospheric Effects

`src/render/atmosphere` owns the diorama's depth effects, kept subtle so they
enhance the miniature-model look without hiding geometry:

- **Distance fog** whose colour tracks the day/night sky every frame — a
  bounded blend toward a warm cream haze by day and a deep blue haze at night
  — with density held inside fixed bounds so the city never disappears.
- **Ambient occlusion** through one post-processing pass at a low blend
  intensity: contact shading in corners and under eaves, never dark enough to
  obscure buildings.
- **One subtle post chain** (scene render → AO → output) built from three's
  bundled passes; the chain ends in an output pass so colours match the
  direct-render path exactly.

Bounds: post-processing runs only while the adaptive frame budget holds full
detail; reduced and minimal levels draw plain with fog only, so slow hardware
degrades the effect set rather than the framerate. Bloom and depth of field
remain out of scope.

## Out of Scope for This Card

- Individual building designs (M1.7–M1.18).
- Street furniture and vegetation assets (M1.19).
- Day/night cycle or time-of-day lighting changes.
- Simulation logic changes.
