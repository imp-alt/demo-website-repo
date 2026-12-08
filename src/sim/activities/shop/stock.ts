import type { Inventory } from "../../../buildings/grocery-types.js";

/**
 * Default units seeded per item when a store's shelves are seeded from a
 * grocery entity. The number is a tunable starting stock; the shop module
 * depends only on the shape (units per item, never negative), not on the
 * particular value.
 */
export const DEFAULT_UNITS_PER_ITEM = 10;

/**
 * The mutable grocery stock owned by the shop module.
 *
 * A grocery store entity carries its inventory as frozen data; the shelves
 * that shoppers actually deplete live here instead, keyed by building id
 * with one unit count per item — the same split as the reservation ledger
 * and the home pantry: entities stay frozen, and the ledger owns the state
 * that outlives individual activities.
 *
 * Invariants: unit counts are never negative — `buy` refuses an empty
 * shelf without touching it — and seeding replaces a store's shelves
 * wholesale, so a restock is one atomic state change. Times, timers, and
 * randomness play no part: state changes only when a caller invokes a
 * method.
 */
export class GroceryStock {
  private readonly shelves = new Map<string, Map<string, number>>();

  private shelfFor(buildingId: string): Map<string, number> {
    let shelf = this.shelves.get(buildingId);
    if (!shelf) {
      shelf = new Map<string, number>();
      this.shelves.set(buildingId, shelf);
    }
    return shelf;
  }

  /**
   * Replaces `buildingId`'s shelves with one entry per `items` name, each
   * holding `unitsPerItem` units. Item order is preserved so a shopper's
   * "first item on the shelf" pick is deterministic.
   */
  seed(
    buildingId: string,
    items: readonly string[],
    unitsPerItem: number = DEFAULT_UNITS_PER_ITEM
  ): void {
    const shelf = this.shelfFor(buildingId);
    shelf.clear();
    const units = Math.max(0, Math.floor(unitsPerItem));
    for (const item of items) {
      shelf.set(item, units);
    }
  }

  /**
   * Seeds `buildingId`'s shelves from a grocery entity's static inventory
   * lists (food first, then goods). The entity itself is never mutated.
   */
  seedFromInventory(
    buildingId: string,
    inventory: Inventory,
    unitsPerItem: number = DEFAULT_UNITS_PER_ITEM
  ): void {
    this.seed(
      buildingId,
      [...inventory.food, ...inventory.goods],
      unitsPerItem
    );
  }

  /** Units of `item` on `buildingId`'s shelf; 0 for an unknown store or item. */
  unitsOf(buildingId: string, item: string): number {
    return this.shelves.get(buildingId)?.get(item) ?? 0;
  }

  /** Total units across every item on `buildingId`'s shelves; 0 when empty. */
  totalUnits(buildingId: string): number {
    const shelf = this.shelves.get(buildingId);
    if (!shelf) {
      return 0;
    }
    let total = 0;
    for (const units of shelf.values()) {
      total += units;
    }
    return total;
  }

  /** Item names still holding units on `buildingId`'s shelf, in seed order. */
  stockedItems(buildingId: string): readonly string[] {
    const shelf = this.shelves.get(buildingId);
    if (!shelf) {
      return [];
    }
    const items: string[] = [];
    for (const [item, units] of shelf) {
      if (units > 0) {
        items.push(item);
      }
    }
    return items;
  }

  /** True when `buildingId`'s shelves hold at least one unit of anything. */
  hasStock(buildingId: string): boolean {
    return this.totalUnits(buildingId) > 0;
  }

  /**
   * Removes one unit of `item` from `buildingId`'s shelf. Returns false —
   * without touching the shelf — when the item is out of stock, so an
   * empty shelf is never driven negative and a failed buy is observable
   * by the caller.
   */
  buy(buildingId: string, item: string): boolean {
    const shelf = this.shelves.get(buildingId);
    const units = shelf?.get(item) ?? 0;
    if (units <= 0) {
      return false;
    }
    shelf!.set(item, units - 1);
    return true;
  }
}
