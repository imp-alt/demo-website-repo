import type { Position } from "../core/types/index.js";
import type { NavEdgeKind } from "../nav/types.js";

/** A road segment connecting two road nodes. */
export interface RoadSegment {
  readonly id: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly fromPosition: Position;
  readonly toPosition: Position;
  readonly width: number;
  /** The drivable edge class this segment renders; bridge spans must not
   * follow the terrain surface under them. */
  readonly kind?: NavEdgeKind;
}

/** An intersection where multiple road edges meet. */
export interface Intersection {
  readonly id: string;
  readonly position: Position;
  readonly connectedEdgeIds: readonly string[];
  readonly width: number;
}

/** A pavement (sidewalk) alongside a road. */
export interface Pavement {
  readonly id: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly fromPosition: Position;
  readonly toPosition: Position;
  readonly width: number;
}

/** A pedestrian crossing (crosswalk) at an intersection. */
export interface Crossing {
  readonly id: string;
  readonly position: Position;
  readonly direction: "x" | "z";
  readonly stripeCount: number;
  readonly width: number;
}

/** The complete road layout derived from a navigation graph. */
export interface RoadLayout {
  readonly segments: readonly RoadSegment[];
  readonly intersections: readonly Intersection[];
  readonly pavements: readonly Pavement[];
  readonly crossings: readonly Crossing[];
}
