import type { Position } from "../../core/types/index.js";

/** A kind of vegetation. */
export type VegetationKind = "tree" | "bush";

/** A single vegetation placement derived from a road layout. */
export interface VegetationPlacement {
  readonly kind: VegetationKind;
  readonly position: Position;
  /** Y-rotation in radians for deterministic orientation variety. */
  readonly rotationY: number;
  /** Uniform scale multiplier for size variety. */
  readonly scale: number;
}

/** The complete set of vegetation placements for a road layout. */
export interface VegetationLayout {
  readonly placements: readonly VegetationPlacement[];
}
