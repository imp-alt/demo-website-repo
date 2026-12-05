import type { Money } from "./money";
import type { Position } from "./position";

/** A citizen agent in the simulation. */
export interface Citizen {
  readonly id: string;
  readonly name: string;
  readonly position: Position;
  readonly needs: Record<string, number>;
  readonly money: Money;
  readonly currentActivity: string | null;
  readonly homeBuildingId: string | null;
  readonly workBuildingId: string | null;
}
