/** The size tiers a settlement belongs to; density profiles hang off these. */
export type SettlementType = "city" | "town" | "village";

/** Every settlement tier, densest first. */
export const SETTLEMENT_TYPES: readonly SettlementType[] = [
  "city",
  "town",
  "village",
];

/** A generated world must split at least this many ways to be a region. */
export const MIN_SETTLEMENTS = 2;

/** Beyond this many the block grid cannot keep regions readable. */
export const MAX_SETTLEMENTS = 5;

/** True when the value is one of the known settlement tiers. */
export function isSettlementType(value: unknown): value is SettlementType {
  return (
    typeof value === "string" &&
    (SETTLEMENT_TYPES as readonly string[]).includes(value)
  );
}

/**
 * One settlement declared by a world definition. Sizes and district mixes
 * come from the settlement type's profile in `profiles.ts`; the declaration
 * only fixes identity, name, and how many residents the settlement aspires
 * to hold.
 */
export interface SettlementDefinition {
  /** Unique settlement identifier within its world. */
  readonly id: string;
  /** Size tier selecting the density profile. */
  readonly type: SettlementType;
  /** Human-readable place name shown to observers. */
  readonly name: string;
  /** Residents the spawn allocator steers toward; positive integer. */
  readonly populationTarget: number;
}

/**
 * A settlement as it materialised for one generated world: the declared
 * identity plus the block rectangle and districts it owns on the shared map.
 */
export interface GeneratedSettlement {
  /** The settlement identifier from the definition. */
  readonly id: string;
  /** The size tier copied from the definition. */
  readonly type: SettlementType;
  /** The place name copied from the definition. */
  readonly name: string;
  /** The population target copied from the definition. */
  readonly populationTarget: number;
  /** Inclusive block-row / block-column rectangle this settlement owns. */
  readonly blockRange: {
    readonly minRow: number;
    readonly maxRow: number;
    readonly minCol: number;
    readonly maxCol: number;
  };
  /** World-space bounding box covering every owned block interior. */
  readonly bounds: {
    readonly minX: number;
    readonly maxX: number;
    readonly minZ: number;
    readonly maxZ: number;
  };
  /** Districts this settlement owns, in profile order. */
  readonly districtIds: readonly string[];
}
