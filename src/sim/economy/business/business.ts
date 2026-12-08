/**
 * The financial state of one business, as a read-only snapshot.
 *
 * Every amount is an integer number of cents. The snapshot is a copy:
 * reading it never changes the tracked state, and later sales or cost
 * accruals never change an earlier snapshot.
 */
export interface BusinessFinancesState {
  /** Cumulative revenue from sales, in integer cents. */
  readonly revenueCents: number;

  /** Cumulative operating costs, in integer cents. */
  readonly operatingCostCents: number;

  /** Revenue minus operating costs, in integer cents; negative is a loss. */
  readonly profitCents: number;

  /** True when operating costs exceed revenue: the business is failing. */
  readonly unprofitable: boolean;
}

/**
 * Per-business financial state: cumulative revenue from sales, operating
 * costs accrued over simulated time, and the derived profitability that
 * shows when a business fails financially.
 *
 * The module owns the state; the caller drives it. Revenue arrives when a
 * sale completes (the purchase transaction records it through
 * `recordRevenue`), and operating costs arrive when the caller advances
 * simulated time through `accrueOperatingCosts`, the same way the caller
 * advances activities. A business is known once revenue has been recorded
 * for it or an operating-cost rate has been set; unknown businesses read
 * as null from `financesOf`.
 *
 * Invariants: revenue and operating costs are integer cents and never
 * change except through this class's methods. Invalid inputs — a
 * non-integer or negative amount, a negative rate, a negative or
 * non-finite elapsed time — are refused without changing any state.
 */
export class BusinessFinances {
  private readonly revenue = new Map<string, number>();
  private readonly operatingCosts = new Map<string, number>();
  private readonly costRates = new Map<string, number>();
  /**
   * Unbilled fractional cents per business. Accrual charges only whole
   * cents, so every stored amount stays an integer; the remainder carries
   * into later accruals and is charged once it reaches a whole cent.
   */
  private readonly costCarry = new Map<string, number>();

  /**
   * Sets `businessId`'s operating-cost rate, in integer cents per
   * simulated second. A negative or non-integer rate is refused without
   * changing any state.
   */
  setOperatingCostRate(businessId: string, centsPerSecond: number): void {
    if (!Number.isInteger(centsPerSecond) || centsPerSecond < 0) {
      return;
    }
    this.costRates.set(businessId, centsPerSecond);
    this.register(businessId);
  }

  /**
   * Records `amountCents` of sales revenue for `businessId`. A negative or
   * non-integer amount is refused without changing any state.
   */
  recordRevenue(businessId: string, amountCents: number): void {
    if (!Number.isInteger(amountCents) || amountCents < 0) {
      return;
    }
    this.register(businessId);
    this.revenue.set(
      businessId,
      (this.revenue.get(businessId) ?? 0) + amountCents
    );
  }

  /**
   * Accrues operating costs for every registered rate over `dtSeconds` of
   * simulated time and adds them to each business's cumulative costs. A
   * negative or non-finite duration is refused without changing any state.
   */
  accrueOperatingCosts(dtSeconds: number): void {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) {
      return;
    }
    for (const [businessId, rate] of this.costRates) {
      if (rate === 0) {
        continue;
      }
      const carry = (this.costCarry.get(businessId) ?? 0) + rate * dtSeconds;
      const wholeCents = Math.floor(carry);
      this.costCarry.set(businessId, carry - wholeCents);
      if (wholeCents > 0) {
        this.operatingCosts.set(
          businessId,
          (this.operatingCosts.get(businessId) ?? 0) + wholeCents
        );
      }
    }
  }

  /**
   * A read-only snapshot of `businessId`'s finances, or null when the
   * business has no financial history (no recorded revenue and no
   * operating-cost rate).
   */
  financesOf(businessId: string): BusinessFinancesState | null {
    if (!this.revenue.has(businessId) && !this.costRates.has(businessId)) {
      return null;
    }
    const revenueCents = this.revenue.get(businessId) ?? 0;
    const operatingCostCents = this.operatingCosts.get(businessId) ?? 0;
    const profitCents = revenueCents - operatingCostCents;
    return {
      revenueCents,
      operatingCostCents,
      profitCents,
      unprofitable: profitCents < 0,
    };
  }

  /** The IDs of every business with a financial history, in first-seen order. */
  listBusinessIds(): readonly string[] {
    return [...this.revenue.keys(), ...this.costRates.keys()].filter(
      (businessId, index, all) => all.indexOf(businessId) === index
    );
  }

  /** Marks `businessId` as having a financial history, at zero. */
  private register(businessId: string): void {
    if (!this.revenue.has(businessId)) {
      this.revenue.set(businessId, 0);
    }
  }
}
