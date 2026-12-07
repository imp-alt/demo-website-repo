import type { Position } from "../../core/types/index.js";

/** A kind of street furniture. */
export type FurnitureKind = "streetlight" | "bench" | "sign" | "bin" | "fence";

/** A single street furniture placement derived from a road layout. */
export interface FurniturePlacement {
  readonly kind: FurnitureKind;
  readonly position: Position;
  /** Y-rotation in radians; orients the item perpendicular to the road. */
  readonly rotationY: number;
}

/** The complete set of street furniture placements for a road layout. */
export interface FurnitureLayout {
  readonly placements: readonly FurniturePlacement[];
}
