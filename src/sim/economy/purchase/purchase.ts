import type { Citizen } from "../../../core/types/index.js";
import type { BusinessFinances } from "../business/index.js";
import type { EconomicEventRecorder } from "../../events/economic/index.js";

/**
 * The stock ledger a purchase decrements. `GroceryStock` satisfies this
 * structurally, so the purchase module never imports the shop activity's
 * shelves: it only needs a shelf that refuses an empty item without
 * touching it.
 */
export interface PurchaseStock {
  /**
   * Removes one unit of `item` from `businessId`'s shelf. Returns false —
   * without touching the shelf — when the item is out of stock.
   */
  buy(businessId: string, item: string): boolean;
}

/**
 * Per-business integer-cent balances.
 *
 * The `Building` entity stays frozen and carries no money, so the balance
 * a purchase credits lives here instead — the same split as the grocery
 * shelves and the reservation ledger: the entity is data, the ledger owns
 * the state that outlives individual transactions. Cumulative revenue,
 * operating costs, and profitability are owned by `BusinessFinances`
 * (`src/sim/economy/business`); this ledger only receives what purchases
 * pay in.
 *
 * Invariants: balances are integer cents and never change except through
 * ledger methods. An unknown business has balance 0.
 */
export class BusinessLedger {
  private readonly balances = new Map<string, number>();

  /** Integer-cent balance of `businessId`; 0 for an unknown business. */
  balanceOf(businessId: string): number {
    return this.balances.get(businessId) ?? 0;
  }

  /** Credits `amountCents` to `businessId`'s balance. */
  credit(businessId: string, amountCents: number): void {
    this.balances.set(businessId, this.balanceOf(businessId) + amountCents);
  }
}

/** A retail purchase: buy `item` at `businessId` for `priceCents`. */
export interface PurchaseRequest {
  /** The business receiving the payment (building id). */
  readonly businessId: string;
  /** The item being bought; the stock ledger decrements this name. */
  readonly item: string;
  /** The price, in integer cents. */
  readonly priceCents: number;
}

/** Why a purchase was refused. */
export type PurchaseRefusal =
  /** The price is not a non-negative integer number of cents. */
  | "invalid-price"
  /** The citizen's balance is below the price. */
  | "insufficient-funds"
  /** The business's shelf holds no unit of the item. */
  | "out-of-stock";

/**
 * The result of one purchase attempt: either the price that moved, or the
 * reason nothing moved.
 */
export type PurchaseOutcome =
  | { readonly ok: true; readonly priceCents: number }
  | { readonly ok: false; readonly reason: PurchaseRefusal };

/** The ledgers a purchase transaction moves against. */
export interface PurchaseLedgers {
  /** The business ledger that receives the price. */
  readonly businesses: BusinessLedger;
  /** The stock ledger whose shelf gives up the item. */
  readonly stock: PurchaseStock;
  /**
   * The cumulative revenue tracker that records the price when the
   * purchase succeeds; revenue is not recorded when it is absent.
   */
  readonly finances?: BusinessFinances;
  /**
   * The economic event log that receives a purchase-completed record
   * with the transaction's cause context; nothing is recorded when it
   * is absent. Refusals move no money and never reach the log.
   */
  readonly events?: EconomicEventRecorder;
}

/**
 * Executes one retail purchase as a single all-or-nothing transaction:
 * the price moves from the citizen's money balance to the business's
 * ledger balance, and one unit of the item leaves the business's shelf.
 *
 * Atomicity: both preconditions — the citizen can afford the price and the
 * shelf holds the item — are verified before any mutation, and every step
 * after the stock decrement is unconditional arithmetic on checked values,
 * so a purchase either moves money and stock together or touches nothing.
 * A refusal (invalid price, insufficient funds, empty shelf) returns a
 * reason and leaves the citizen, the ledger, and the shelves untouched;
 * no purchase is ever applied twice by one call.
 *
 * A successful purchase also records the price as the business's revenue
 * when the ledgers carry a `BusinessFinances` tracker, and records a
 * purchase-completed economic event with its cause context when they
 * carry an `EconomicEventRecorder`; a refused purchase records neither,
 * because it moves no money.
 *
 * The citizen's fields are readonly, so the balance is updated through the
 * same mutable-internal cast the finance and movement systems use; the
 * citizen's currency is kept and the amount stays integer cents.
 */
export function executePurchase(
  citizen: Citizen,
  request: PurchaseRequest,
  ledgers: PurchaseLedgers
): PurchaseOutcome {
  const price = request.priceCents;
  // A negative or fractional price would invert or corrupt the transfer;
  // refuse it before touching anything.
  if (!Number.isInteger(price) || price < 0) {
    return { ok: false, reason: "invalid-price" };
  }
  if (citizen.money.amount < price) {
    return { ok: false, reason: "insufficient-funds" };
  }
  // The only fallible mutation: the shelf refuses an empty item without
  // touching it, so a failed decrement leaves no money moved yet.
  if (!ledgers.stock.buy(request.businessId, request.item)) {
    return { ok: false, reason: "out-of-stock" };
  }
  const mutable = citizen as { money: { amount: number; currency: string } };
  mutable.money = {
    ...mutable.money,
    amount: mutable.money.amount - price,
  };
  ledgers.businesses.credit(request.businessId, price);
  ledgers.finances?.recordRevenue(request.businessId, price);
  ledgers.events?.recordPurchase({
    citizenId: citizen.id,
    businessId: request.businessId,
    item: request.item,
    priceCents: price,
  });
  return { ok: true, priceCents: price };
}
