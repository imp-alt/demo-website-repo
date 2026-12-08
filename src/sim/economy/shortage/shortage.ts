function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * A business's ingredient stock, as a read-only snapshot. The snapshot is
 * a copy: reading it never changes the tracked state.
 */
export interface BusinessStockState {
  /** The business's identifier. */
  readonly businessId: string;
  /** The ingredients the business was registered with, in registration order. */
  readonly ingredients: readonly string[];
  /** Units held per ingredient; ingredients with no stock read as 0. */
  readonly stock: Readonly<Record<string, number>>;
}

interface BusinessStock {
  readonly ingredients: readonly string[];
  readonly stock: Map<string, number>;
}

/**
 * Per-business ingredient stock and the service-availability gate derived
 * from it: a business runs out of ingredients, and a business without
 * ingredients stops serving.
 *
 * The module owns the state; the caller drives it. A business is
 * registered with the ingredient names it needs, stock is seeded through
 * `setStock` or added through `restock`, and each served meal gives one
 * unit up through `consume`. `isServing` is derived, never stored: a
 * business serves while it holds at least one unit of every registered
 * ingredient, so the moment any ingredient hits zero the business stops
 * serving and resumes only when restocked.
 *
 * A business the tracker does not know is never shown short — `isServing`
 * returns true for it — so wiring the gate into an activity cannot block
 * a business the caller has not modelled.
 *
 * Invariants: stock never goes negative — `consume` refuses an empty or
 * untracked ingredient without touching the stock — and registration
 * replaces a business's ingredients wholesale, so re-registering resets
 * its stock. Invalid inputs — an empty id, a malformed ingredient list,
 * a negative or non-finite amount — are refused without changing any
 * state.
 */
export class ShortageTracker {
  private readonly businesses = new Map<string, BusinessStock>();

  /**
   * Registers `businessId` with the ingredient names it needs, seeding
   * every ingredient at zero stock. Registering replaces any previous
   * registration and its stock. Empty ids, a non-array ingredient list,
   * or a malformed ingredient name are refused without changing any
   * state.
   */
  register(businessId: string, ingredients: readonly string[]): void {
    if (!isNonEmptyString(businessId)) {
      return;
    }
    if (!Array.isArray(ingredients)) {
      return;
    }
    for (const ingredient of ingredients) {
      if (!isNonEmptyString(ingredient)) {
        return;
      }
    }
    const stock = new Map<string, number>();
    for (const ingredient of ingredients) {
      stock.set(ingredient, 0);
    }
    this.businesses.set(businessId, { ingredients: [...ingredients], stock });
  }

  /**
   * Sets `businessId`'s stock of `ingredient` to `units`, replacing any
   * previous amount. An unknown business, an unregistered ingredient, or
   * a negative or non-finite amount is refused without changing any
   * state.
   */
  setStock(businessId: string, ingredient: string, units: number): void {
    if (!isFiniteNumber(units) || units < 0) {
      return;
    }
    const business = this.businesses.get(businessId);
    if (!business || !business.stock.has(ingredient)) {
      return;
    }
    business.stock.set(ingredient, units);
  }

  /**
   * Adds `units` to `businessId`'s stock of `ingredient`. The same
   * inputs as `setStock` are refused without changing any state; stock
   * has no cap, so a restock can exceed the seeded amount.
   */
  restock(businessId: string, ingredient: string, units: number): void {
    if (!isFiniteNumber(units) || units < 0) {
      return;
    }
    const business = this.businesses.get(businessId);
    if (!business || !business.stock.has(ingredient)) {
      return;
    }
    const current = business.stock.get(ingredient) ?? 0;
    business.stock.set(ingredient, current + units);
  }

  /** Units of `ingredient` at `businessId`; 0 when unknown or untracked. */
  stockOf(businessId: string, ingredient: string): number {
    return this.businesses.get(businessId)?.stock.get(ingredient) ?? 0;
  }

  /**
   * Removes one unit of `ingredient` from `businessId`'s stock. Returns
   * false — without touching the stock — when the business is unknown,
   * the ingredient is untracked, or the stock is empty, so an empty
   * stock is never driven negative and a failed consume is observable by
   * the caller.
   */
  consume(businessId: string, ingredient: string): boolean {
    const business = this.businesses.get(businessId);
    if (!business) {
      return false;
    }
    const units = business.stock.get(ingredient) ?? 0;
    if (units <= 0) {
      return false;
    }
    business.stock.set(ingredient, units - 1);
    return true;
  }

  /**
   * True when `businessId` can serve right now: every registered
   * ingredient holds at least one unit. Derived from the stock, never
   * stored separately, so restocking is what resumes service. A business
   * the tracker does not know serves by default — an unmodelled business
   * can never be shown short.
   */
  isServing(businessId: string): boolean {
    const business = this.businesses.get(businessId);
    if (!business) {
      return true;
    }
    for (const ingredient of business.ingredients) {
      if ((business.stock.get(ingredient) ?? 0) <= 0) {
        return false;
      }
    }
    return true;
  }

  /**
   * The registered ingredients of `businessId` that hold no stock, in
   * registration order; an empty list when the business serves or is
   * unknown. The names a shortage notice would carry.
   */
  missingIngredientsOf(businessId: string): readonly string[] {
    const business = this.businesses.get(businessId);
    if (!business) {
      return [];
    }
    return business.ingredients.filter(
      (ingredient) => (business.stock.get(ingredient) ?? 0) <= 0
    );
  }

  /**
   * A read-only snapshot of `businessId`'s stock, or null when the
   * business is not registered.
   */
  stockStateOf(businessId: string): BusinessStockState | null {
    const business = this.businesses.get(businessId);
    if (!business) {
      return null;
    }
    const stock: Record<string, number> = {};
    for (const ingredient of business.ingredients) {
      stock[ingredient] = business.stock.get(ingredient) ?? 0;
    }
    return {
      businessId,
      ingredients: [...business.ingredients],
      stock,
    };
  }

  /** The IDs of every registered business, in first-seen order. */
  listBusinessIds(): readonly string[] {
    return [...this.businesses.keys()];
  }
}
