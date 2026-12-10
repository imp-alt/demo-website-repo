/**
 * The kinds of money the city collects. Taxes are levied on citizens and
 * businesses; fees are charged for specific municipal interactions. A full
 * tax code is out of scope; only the collected amounts are tracked.
 */
export type IncomeKind = "tax" | "fee";

const INCOME_KINDS: readonly IncomeKind[] = ["tax", "fee"];

/**
 * One budget disruption: when it started and when funding was restored. A
 * disruption still in progress reads `endedAt` as null.
 */
export interface BudgetDisruption {
  /** Simulated second the disruption started at. */
  readonly startedAt: number;

  /** Simulated second funding was restored; null while it lasts. */
  readonly endedAt: number | null;
}

/**
 * The city's financial position, as a read-only snapshot. Every amount is
 * an integer number of cents. The snapshot is a copy: reading it never
 * changes the tracked state, and later entries never change an earlier
 * snapshot.
 */
export interface CityFinancesState {
  /** Income minus spending, in integer cents; negative is a deficit. */
  readonly balanceCents: number;

  /** Cumulative tax income, in integer cents. */
  readonly taxIncomeCents: number;

  /** Cumulative fee income, in integer cents. */
  readonly feeIncomeCents: number;

  /** Cumulative income of every kind, in integer cents. */
  readonly totalIncomeCents: number;

  /** Cumulative spending on municipal services, in integer cents. */
  readonly totalSpentCents: number;

  /** True while a disruption is in progress and services are unfunded. */
  readonly disrupted: boolean;
}

/**
 * One municipal service's funded state, as a read-only snapshot. The
 * snapshot is a copy: reading it never changes the tracked state.
 */
export interface MunicipalServiceState {
  /** The service's identifier. */
  readonly serviceId: string;

  /**
   * The service's operating cost, in cents per simulated second. The rate
   * may be fractional; spending accrues in whole cents only.
   */
  readonly costCentsPerSecond: number;

  /** Whole cents spent on the service since registration. */
  readonly spentCents: number;

  /**
   * False while a disruption is in progress: the service receives no
   * funding and its costs do not accrue until funding is restored.
   */
  readonly funded: boolean;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isIncomeKind(value: unknown): value is IncomeKind {
  return INCOME_KINDS.includes(value as IncomeKind);
}

/** The ledger one registered municipal service keeps inside the budget. */
interface ServiceLedger {
  /** Operating cost in cents per simulated second. */
  readonly costCentsPerSecond: number;

  /** Whole cents spent so far; only ever increases through `advance`. */
  spentCents: number;

  /** Fractional cents earned but not yet reached a whole cent. */
  carry: number;
}

/**
 * The city's municipal budget: income collected as taxes and fees, spending
 * on registered municipal services, and disruptions that cut service funding
 * until restored.
 *
 * The module owns the state; the caller drives it. Income arrives when the
 * caller records a collection (`recordIncome`), each municipal service is
 * registered with an operating-cost rate, and `advance` moves simulated time
 * forward: every funded service earns whole cents of spending from its rate
 * (fractional cents carry into later advances) and leaves the balance. While
 * a disruption is in progress, services are unfunded: their costs do not
 * accrue and restoring funding resumes them on the next advance. Whatever
 * the balance holds stays visible — spending past income shows as a deficit,
 * never silently lost.
 *
 * Deficit policy — borrowing, austerity, service shutdowns beyond the
 * funding gate — is out of scope; this budget only tracks, gates, and
 * exposes its state.
 *
 * Invariants: recorded amounts are integer cents; accrued spending is whole
 * cents that only ever increase through `advance`; the balance always equals
 * total income minus total spending; at most one disruption is in progress.
 * Invalid inputs — an unknown income kind, an empty id, a non-integer or
 * negative amount, a negative or non-finite rate, time, or duration — are
 * refused without changing any state.
 */
export class MunicipalBudget {
  private balanceCents = 0;
  private readonly incomeByKind = new Map<IncomeKind, number>();
  private totalSpentCents = 0;
  private readonly services = new Map<string, ServiceLedger>();
  private activeDisruption: BudgetDisruption | null = null;
  private readonly disruptionRecords: BudgetDisruption[] = [];

  constructor() {
    for (const kind of INCOME_KINDS) {
      this.incomeByKind.set(kind, 0);
    }
  }

  /**
   * Records `amountCents` of `kind` income collected by the city and adds
   * it to the balance. An unknown kind, a negative, or a non-integer amount
   * is refused without changing any state.
   */
  recordIncome(kind: IncomeKind, amountCents: number): void {
    if (!isIncomeKind(kind)) {
      return;
    }
    if (!Number.isInteger(amountCents) || amountCents < 0) {
      return;
    }
    this.incomeByKind.set(
      kind,
      (this.incomeByKind.get(kind) ?? 0) + amountCents
    );
    this.balanceCents += amountCents;
  }

  /**
   * Registers `serviceId` with its operating cost, in cents per simulated
   * second. Registering replaces any previous registration and its spending
   * history. A negative or non-finite rate is refused without changing any
   * state.
   */
  registerService(serviceId: string, costCentsPerSecond: number): void {
    if (!isNonEmptyString(serviceId)) {
      return;
    }
    if (!Number.isFinite(costCentsPerSecond) || costCentsPerSecond < 0) {
      return;
    }
    this.services.set(serviceId, {
      costCentsPerSecond,
      spentCents: 0,
      carry: 0,
    });
  }

  /**
   * Advances every funded service by `dtSeconds` of simulated time: each
   * service earns whole cents of spending from its rate, fractions carry
   * into later advances, and the total leaves the balance. While a
   * disruption is in progress, nothing accrues and the balance is untouched.
   * A negative or non-finite duration is refused without changing any state.
   */
  advance(dtSeconds: number): void {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) {
      return;
    }
    if (this.activeDisruption) {
      return;
    }
    for (const ledger of this.services.values()) {
      // The rate is a per-second cost, so the whole cents an advance spends
      // scale with its duration; fractions never enter the ledgers.
      const carry = ledger.carry + ledger.costCentsPerSecond * dtSeconds;
      const wholeCents = Math.floor(carry);
      ledger.carry = carry - wholeCents;
      ledger.spentCents += wholeCents;
      this.totalSpentCents += wholeCents;
      this.balanceCents -= wholeCents;
    }
  }

  /**
   * Starts a budget disruption at simulated second `time`: service funding
   * is cut — costs stop accruing and every service reads unfunded — until
   * `restoreFunding`. A disruption already in progress is not restarted. A
   * negative or non-finite time is refused without changing any state.
   */
  triggerDisruption(time: number): void {
    if (!Number.isFinite(time) || time < 0) {
      return;
    }
    if (this.activeDisruption) {
      return;
    }
    const record: BudgetDisruption = { startedAt: time, endedAt: null };
    this.activeDisruption = record;
    this.disruptionRecords.push(record);
  }

  /**
   * Ends the disruption in progress at simulated second `time`: the
   * recorded disruption closes and services are funded again on the next
   * advance. A disruption that is not in progress is a no-op. A negative or
   * non-finite time is refused without changing any state.
   */
  restoreFunding(time: number): void {
    if (!Number.isFinite(time) || time < 0) {
      return;
    }
    const disruption = this.activeDisruption;
    if (!disruption) {
      return;
    }
    disruption.endedAt = time;
    this.activeDisruption = null;
  }

  /**
   * A read-only snapshot of the city's financial position: balance, income
   * by kind and in total, cumulative spending, and whether a disruption is
   * in progress.
   */
  finances(): CityFinancesState {
    let totalIncomeCents = 0;
    for (const amount of this.incomeByKind.values()) {
      totalIncomeCents += amount;
    }
    return {
      balanceCents: this.balanceCents,
      taxIncomeCents: this.incomeByKind.get("tax") ?? 0,
      feeIncomeCents: this.incomeByKind.get("fee") ?? 0,
      totalIncomeCents,
      totalSpentCents: this.totalSpentCents,
      disrupted: this.activeDisruption !== null,
    };
  }

  /**
   * A read-only snapshot of `serviceId`'s funded state, or null when the
   * service is not registered. `funded` is false while a disruption is in
   * progress.
   */
  serviceOf(serviceId: string): MunicipalServiceState | null {
    const ledger = this.services.get(serviceId);
    if (!ledger) {
      return null;
    }
    return {
      serviceId,
      costCentsPerSecond: ledger.costCentsPerSecond,
      spentCents: ledger.spentCents,
      funded: this.activeDisruption === null,
    };
  }

  /** Read-only snapshots of every registered service, in registration order. */
  allServices(): readonly MunicipalServiceState[] {
    const states: MunicipalServiceState[] = [];
    for (const serviceId of this.services.keys()) {
      const state = this.serviceOf(serviceId);
      if (state) {
        states.push(state);
      }
    }
    return states;
  }

  /**
   * Every disruption the budget has recorded, oldest first. A disruption
   * still in progress reads `endedAt` as null.
   */
  disruptionHistory(): readonly BudgetDisruption[] {
    return this.disruptionRecords.slice();
  }
}
