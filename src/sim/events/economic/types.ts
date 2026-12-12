/**
 * Typed economic event — a discriminated union keyed by `type`.
 *
 * Every variant carries its cause context: who was involved and what
 * moved. The union is open — later economic transaction kinds add
 * variants here without changing the ones below. Events carry no
 * simulation timestamp: the transaction functions that produce them
 * receive no tick or time today.
 */

/** The cause context of a completed retail purchase. */
export interface PurchaseCause {
  /** The citizen whose balance paid the price. */
  readonly citizenId: string;
  /** The business whose ledger received the price. */
  readonly businessId: string;
  /** The item the purchase moved off the business's shelf. */
  readonly item: string;
  /** The price that moved, in integer cents. */
  readonly priceCents: number;
}

/** The cause context of a completed income payment. */
export interface IncomeCause {
  /** The citizen whose balance received the payment. */
  readonly citizenId: string;
  /** The employer paying the income (building id or name). */
  readonly employer: string;
  /** The amount paid, in integer cents. */
  readonly amountCents: number;
}

/** The cause context of a completed inter-settlement trade sale. */
export interface TradeCause {
  /** The settlement the cargo was bought from, holding the surplus. */
  readonly fromSettlementId: string;
  /** The settlement the cargo was sold to, where demand exceeded supply. */
  readonly toSettlementId: string;
  /** The good that changed hands (a core resource id). */
  readonly good: string;
  /** Units sold at the destination. */
  readonly units: number;
  /** Sale price per unit at the moment of the sale, in integer cents. */
  readonly unitPriceCents: number;
}

/** A retail purchase completed: money and stock moved together. */
export interface PurchaseCompletedEvent extends PurchaseCause {
  readonly type: "purchase-completed";
}

/** An income payment completed: an employer credited a citizen. */
export interface IncomePaidEvent extends IncomeCause {
  readonly type: "income-paid";
}

/** An inter-settlement trade sale completed by a merchant truck. */
export interface TradeCompletedEvent extends TradeCause {
  readonly type: "trade-completed";
}

/** Every recorded economic transaction, tagged by `type`. */
export type EconomicEvent =
  PurchaseCompletedEvent | IncomePaidEvent | TradeCompletedEvent;

/** The discriminant values of {@link EconomicEvent}. */
export type EconomicEventType = EconomicEvent["type"];
