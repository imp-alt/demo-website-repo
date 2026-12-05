/** Shared resource identifiers used across the simulation. */
export const FOOD = "food" as const;
export const WATER = "water" as const;
export const ELECTRICITY = "electricity" as const;
export const WASTE = "waste" as const;

/** A resource type identifier. */
export type ResourceId =
  typeof FOOD | typeof WATER | typeof ELECTRICITY | typeof WASTE;

/** A resource stock or flow tracked by the simulation. */
export interface Resource {
  readonly id: string;
  readonly type: ResourceId;
  readonly amount: number;
}
