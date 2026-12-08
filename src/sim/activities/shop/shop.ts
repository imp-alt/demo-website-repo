import type { Building, Citizen } from "../../../core/types/index.js";
import type { NavGraph } from "../../../nav/types.js";
import { findNearestNode } from "../../../nav/pathfinding.js";
import { resetMovement, updateCitizenMovement } from "../../movement.js";
import type { OccupancyTracker } from "../../occupancy.js";
import type { BusinessFinances } from "../../economy/business/index.js";
import {
  type BusinessLedger,
  executePurchase,
} from "../../economy/purchase/index.js";
import { GroceryStock } from "./stock.js";

/**
 * Distance (world units) within which a citizen counts as having reached
 * the store's entry point. Movement snaps to graph nodes, so arrival is
 * exact in well-connected graphs; the threshold absorbs overshoot between
 * ticks where a node position differs slightly from the entry.
 */
const ARRIVAL_THRESHOLD = 0.75;

/** Lifecycle of a shop activity. */
export type ShopPhase = "walking-to-store" | "shopping" | "done";

/** Default shopping trip length in simulated seconds. */
export const DEFAULT_SHOPPING_DURATION_SECONDS = 60;

/**
 * The per-citizen grocery pantry: what each citizen carries home from the
 * store. The shop module owns it — the Citizen entity stays frozen and the
 * pantry outlives individual activities, so items bought on one trip are
 * the items the next query reads.
 */
export class GroceryPantry {
  private readonly items = new Map<string, Map<string, number>>();

  private basketFor(citizenId: string): Map<string, number> {
    let basket = this.items.get(citizenId);
    if (!basket) {
      basket = new Map<string, number>();
      this.items.set(citizenId, basket);
    }
    return basket;
  }

  /** Adds `units` of `item` to `citizenId`'s pantry (default one unit). */
  add(citizenId: string, item: string, units: number = 1): void {
    const basket = this.basketFor(citizenId);
    const amount = Math.max(0, Math.floor(units));
    if (amount === 0) {
      return;
    }
    basket.set(item, (basket.get(item) ?? 0) + amount);
  }

  /** Units of `item` the citizen carries; 0 when the citizen bought none. */
  itemCount(citizenId: string, item: string): number {
    return this.items.get(citizenId)?.get(item) ?? 0;
  }
}

/**
 * Retail-purchase transaction inputs: the business ledger that receives
 * every price and the per-item price table the transactions price against.
 */
export interface ShopPurchaseDeps {
  /** The business ledger that receives each purchase price. */
  readonly businesses: BusinessLedger;
  /** Price of each item in integer cents, keyed by item name. */
  readonly prices: Readonly<Record<string, number>>;
  /**
   * The cumulative revenue tracker that records each purchase price as the
   * store's revenue; revenue is not recorded when it is absent.
   */
  readonly finances?: BusinessFinances;
}

/** Dependencies injected so the activity stays testable and graph-agnostic. */
export interface ShopActivityDeps {
  /** Navigation graph the citizen walks on. */
  readonly navGraph: NavGraph;

  /** Occupancy tracker that receives the entry and exit records. */
  readonly tracker: OccupancyTracker;

  /**
   * Candidate grocery stores in preference order. The citizen shops at the
   * first candidate that can serve (stock on the shelves and room inside);
   * the injected destination is preferred when it can serve.
   */
  readonly candidates: readonly Building[];

  /**
   * The store the decision directed the citizen to. When it cannot serve —
   * empty shelves, no room — the citizen seeks an alternative among the
   * other candidates instead of giving up.
   */
  readonly destinationId: string | null;

  /** The shared store shelves; purchases decrement them, never below zero. */
  readonly stock: GroceryStock;

  /** The citizen's grocery pantry; purchased items land here. */
  readonly pantry: GroceryPantry;

  /**
   * Retail-purchase transaction inputs. When supplied, each buy is one
   * executePurchase transaction: the item's price moves from the citizen's
   * balance to the store's ledger balance and the shelf decrements as one
   * all-or-nothing operation, and the pantry gains the item only when the
   * transaction succeeded. An item absent from `prices` cannot be bought —
   * stock would move without money. Without this dep, shopping moves goods
   * and stock only.
   */
  readonly purchase?: ShopPurchaseDeps;

  /**
   * Shopping trip length in simulated seconds after which the citizen
   * leaves; a fresh ledger is not created here because the caller supplies
   * the shared stock and pantry.
   */
  readonly shoppingDurationSeconds?: number;

  /** Walk speed in world units per second; defaults to the movement speed. */
  readonly walkSpeed?: number;
}

/**
 * A citizen buying groceries at a grocery store, with the store's shelves
 * depleting and the purchased items landing in the citizen's pantry.
 * Advance the activity from the tick loop with `update`; the caller
 * supplies the current simulation time.
 *
 * The citizen walks the navigation graph to the store's entry point (the
 * same convention as the eat activity): on arrival the citizen is recorded
 * as occupied and stops moving; when the trip ends the citizen is placed
 * at the store's exit point and the exit is recorded. Occupancy state
 * lives in the tracker, never on the frozen Citizen object.
 *
 * Path rules, invariants the rest of the sim relies on:
 * - A store serves only while its shelves hold stock and its occupants are
 *   below `capacity`; a store that is out of stock or full is never
 *   entered, so no purchase is fabricated against empty shelves.
 * - Stock is re-checked on arrival because it can drain while the citizen
 *   walks (the same invariant as the eat activity's pantry-drained case);
 *   a store that failed on arrival sends the citizen to the next candidate
 *   that can serve. When no candidate can serve, the activity ends inert:
 *   no entry record, no purchase, no movement.
 * - Money moves only through the purchase transaction: with purchase deps
 *   supplied, each buy is one executePurchase transaction — the item's
 *   price moves from the citizen's balance to the store and the shelf
 *   decrements together — and a refused purchase changes nothing. Without
 *   them, shopping moves goods and stock only.
 */
export class ShopActivity {
  private phase: ShopPhase;
  private store: Building | null;
  private entryNodeId: string | null;
  private readonly shoppingDuration: number;
  private shoppingElapsed = 0;
  private readonly mutableCitizen: { position: Citizen["position"] };

  constructor(
    private readonly citizen: Citizen,
    private readonly deps: ShopActivityDeps
  ) {
    this.shoppingDuration =
      deps.shoppingDurationSeconds ?? DEFAULT_SHOPPING_DURATION_SECONDS;

    // The Citizen interface has readonly fields, so position updates cast
    // to the same mutable internal representation the movement system uses.
    this.mutableCitizen = citizen as { position: Citizen["position"] };

    this.store = this.pickStore();
    if (this.store === null) {
      // Inert from the start: no walk, no occupancy, no purchase.
      this.phase = "done";
      this.entryNodeId = null;
      return;
    }

    this.entryNodeId = findNearestNode(
      this.deps.navGraph,
      this.store.entryPoint
    );
    this.phase = "walking-to-store";

    // Start from a clean route so the walk targets this store's entry.
    resetMovement(citizen);
  }

  /** Current lifecycle phase. */
  get currentPhase(): ShopPhase {
    return this.phase;
  }

  /** True while the citizen is shopping. */
  get isShopping(): boolean {
    return this.phase === "shopping";
  }

  /** The store the citizen is headed to or shopping at, or null when none. */
  get currentStore(): Building | null {
    return this.store;
  }

  /**
   * Advances the activity by `dt` seconds at simulation time `time`.
   *
   * While walking, moves the citizen along the graph toward the store's
   * entry node and re-checks the store on arrival: a store that drained or
   * filled up mid-walk sends the citizen to the next candidate that can
   * serve, or ends the activity inert when none can. On arrival at a store
   * that can serve, the citizen is recorded as occupied, one unit of the
   * first stocked item is bought — the shelf decrements, the pantry gains
   * the item, and with purchase deps supplied the item's price moves from
   * the citizen's balance to the store as part of the same transaction —
   * and the trip ends after the shopping duration: the citizen is placed
   * at the store's exit point and the exit is recorded.
   */
  update(dt: number, time: number): void {
    const store = this.store;
    if (store === null || this.phase === "done") {
      return;
    }

    if (this.phase === "walking-to-store") {
      if (this.entryNodeId !== null) {
        updateCitizenMovement(
          this.citizen,
          this.deps.navGraph,
          dt,
          this.entryNodeId,
          this.deps.walkSpeed
        );
      }
      if (this.distanceToEntry(store) <= ARRIVAL_THRESHOLD) {
        if (!this.canServe(store)) {
          // Shelves drained or the store filled while the citizen walked:
          // seek an alternative, or end inert without an entry record.
          const alternative = this.findAlternative(store);
          if (alternative === null) {
            this.phase = "done";
            return;
          }
          this.retarget(alternative);
          return;
        }
        // Entering means standing at the door: snap to the entry point so
        // the occupied citizen's position is exact for renderer and queries.
        this.mutableCitizen.position = { ...store.entryPoint };
        this.deps.tracker.enterBuilding(this.citizen, store, time);
        this.startShopping(store);
      }
      return;
    }

    // Shopping phase.
    this.shoppingElapsed += dt;
    if (this.shoppingElapsed >= this.shoppingDuration) {
      this.mutableCitizen.position = { ...store.exitPoint };
      this.deps.tracker.exitBuilding(this.citizen, store, time);
      this.phase = "done";
    }
  }

  /** True when the store can serve right now: stock on the shelves, room inside. */
  private canServe(store: Building): boolean {
    return this.deps.stock.hasStock(store.id) && !this.isFull(store);
  }

  /** True when the store's occupants have reached its capacity. */
  private isFull(store: Building): boolean {
    return this.deps.tracker.occupancyCount(store) >= store.capacity;
  }

  /** The preferred store when it can serve, else the first candidate that can. */
  private pickStore(): Building | null {
    const preferred =
      this.deps.destinationId === null
        ? undefined
        : this.deps.candidates.find(
            (candidate) => candidate.id === this.deps.destinationId
          );
    if (preferred !== undefined && this.canServe(preferred)) {
      return preferred;
    }
    return (
      this.deps.candidates.find((candidate) => this.canServe(candidate)) ?? null
    );
  }

  /** The next candidate, other than `store`, that can serve; null when none. */
  private findAlternative(store: Building): Building | null {
    return (
      this.deps.candidates.find(
        (candidate) => candidate.id !== store.id && this.canServe(candidate)
      ) ?? null
    );
  }

  /** Points the citizen at an alternative store and restarts the walk. */
  private retarget(store: Building): void {
    this.store = store;
    this.entryNodeId = findNearestNode(this.deps.navGraph, store.entryPoint);
    resetMovement(this.citizen);
  }

  /**
   * Buys one unit of the first stocked item and starts the shopping timer.
   * With purchase deps the buy is one executePurchase transaction: the
   * item's price moves from the citizen's balance to the store and the
   * shelf decrements together, and the pantry gains the item only when the
   * transaction succeeded — a refused purchase (an item without a price, or
   * one the citizen cannot afford) leaves money, shelf, and pantry
   * untouched. Without purchase deps the buy decrements the shelf directly;
   * the arrival check already verified the store has stock, so that buy
   * cannot fail.
   */
  private startShopping(store: Building): void {
    const items = this.deps.stock.stockedItems(store.id);
    if (items.length > 0) {
      const item = items[0];
      const purchase = this.deps.purchase;
      if (purchase !== undefined) {
        const price =
          item in purchase.prices ? purchase.prices[item] : undefined;
        if (price !== undefined) {
          const outcome = executePurchase(
            this.citizen,
            { businessId: store.id, item, priceCents: price },
            {
              businesses: purchase.businesses,
              stock: this.deps.stock,
              finances: purchase.finances,
            }
          );
          if (outcome.ok) {
            this.deps.pantry.add(this.citizen.id, item);
          }
        }
      } else if (this.deps.stock.buy(store.id, item)) {
        this.deps.pantry.add(this.citizen.id, item);
      }
    }
    this.shoppingElapsed = 0;
    this.phase = "shopping";
  }

  private distanceToEntry(store: Building): number {
    const entry = store.entryPoint;
    const pos = this.mutableCitizen.position;
    const dx = pos.x - entry.x;
    const dy = pos.y - entry.y;
    const dz = pos.z - entry.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
}

/** Convenience factory matching the activity's `shopActivity` name. */
export function shopActivity(
  citizen: Citizen,
  deps: ShopActivityDeps
): ShopActivity {
  return new ShopActivity(citizen, deps);
}
