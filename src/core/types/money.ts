/**
 * Monetary amount.
 *
 * `amount` is stored as integer cents to avoid floating-point drift.
 * For example, $1.50 is represented as 150.
 */
export interface Money {
  readonly amount: number;
  readonly currency: string;
}
