import type { Citizen } from "../../../core/types/index.js";
import type { EconomicEventRecorder } from "../../events/economic/index.js";

/**
 * An income payment from an employer to a citizen.
 *
 * The currency is not carried on the payment: the citizen's balance is
 * typed Money, and the payment keeps the citizen's existing currency.
 */
export interface IncomePayment {
  /** The employer paying the income (building id or name). */
  readonly employer: string;
  /** The amount paid, in integer cents. */
  readonly amountCents: number;
}

/**
 * Credits an employer's income payment to a citizen's money balance.
 *
 * The balance is an integer number of cents; the amount is added
 * without floating-point arithmetic. The citizen object's fields are
 * readonly, so the balance is updated through the same mutable-internal
 * cast the movement and work activities use.
 *
 * When an economic event recorder is supplied, the completed payment is
 * recorded as an income-paid event carrying its cause context — the
 * citizen, the employer, and the amount — so a human can inspect why the
 * payment occurred. Without a recorder the payment still lands; nothing
 * is recorded.
 *
 * The employer is only a reference: its own balance is not debited or
 * modeled here — business finances are owned by
 * `src/sim/economy/business`.
 */
export function payIncome(
  citizen: Citizen,
  payment: IncomePayment,
  events?: EconomicEventRecorder
): void {
  const mutable = citizen as { money: { amount: number; currency: string } };
  mutable.money = {
    ...mutable.money,
    amount: mutable.money.amount + payment.amountCents,
  };
  events?.recordIncome({
    citizenId: citizen.id,
    employer: payment.employer,
    amountCents: payment.amountCents,
  });
}
