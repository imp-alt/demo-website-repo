import type { Position } from "./position";

/** A building placed in the world. */
export interface Building {
  readonly id: string;
  readonly type: string;
  readonly position: Position;
  readonly entryPoint: Position;
  readonly exitPoint: Position;
  readonly capacity: number;
  readonly occupants: readonly string[];
}
