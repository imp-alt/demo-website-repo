import { ELECTRICITY, WATER } from "../../../core/types/index.js";

/**
 * The two utility kinds this network tracks. Electricity and water use the
 * shared resource identifiers from core types; a full grid simulation is
 * out of scope.
 */
export type UtilityId = typeof ELECTRICITY | typeof WATER;

const UTILITY_IDS: readonly UtilityId[] = [ELECTRICITY, WATER];

/**
 * One utility outage: when it started and when supply was restored. An
 * outage still in progress reads `endedAt` as null.
 */
export interface UtilityOutage {
  /** The utility that lost supply. */
  readonly utilityId: UtilityId;

  /** Simulated second the outage started at. */
  readonly startedAt: number;

  /** Simulated second supply was restored; null while the outage lasts. */
  readonly endedAt: number | null;
}

/**
 * One utility's supply state, as a read-only snapshot. The snapshot is a
 * copy: reading it never changes the tracked state.
 */
export interface UtilitySupplyState {
  /** The utility's identifier. */
  readonly utilityId: UtilityId;

  /**
   * The registered supply capacity, in units per simulated second.
   */
  readonly capacity: number;

  /** Units the network can supply per second right now: zero during an outage. */
  readonly available: number;

  /** Units consumed since registration, summed over every building. */
  readonly totalConsumed: number;

  /** Units demanded but not supplied, summed over every advance. */
  readonly unmetDemand: number;

  /**
   * Supplied divided by demanded on the latest advance, bounded to 1: the
   * fraction of demand the network met. Reads 1 when nothing was demanded.
   */
  readonly availability: number;
}

/**
 * One building's utility state, as a read-only snapshot. The snapshot is
 * a copy: reading it never changes the tracked state.
 */
export interface BuildingUtilityState {
  /** The building's identifier. */
  readonly buildingId: string;

  /** Electricity units the building consumes per simulated second. */
  readonly electricityPerSecond: number;

  /** Water units the building consumes per simulated second. */
  readonly waterPerSecond: number;

  /** Whole electricity units consumed so far. */
  readonly electricityConsumed: number;

  /** Whole water units consumed so far. */
  readonly waterConsumed: number;

  /** Whole electricity units demanded but never supplied, ever. */
  readonly electricityUnmet: number;

  /** Whole water units demanded but never supplied, ever. */
  readonly waterUnmet: number;

  /**
   * False when the latest advance could not fully supply the building's
   * demand: an outage or a capacity shortfall makes the building
   * non-operational until supply covers it again.
   */
  readonly operational: boolean;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isUtilityId(value: unknown): value is UtilityId {
  return value === ELECTRICITY || value === WATER;
}

/** Per-second consumption rates one building registers with. */
export interface BuildingRates {
  readonly electricity: number;
  readonly water: number;
}

/** The consumption ledger one building keeps inside the network. */
interface BuildingLedger {
  readonly rates: BuildingRates;
  readonly consumed: Map<UtilityId, number>;
  readonly unmet: Map<UtilityId, number>;

  /** Fractional units each utility has earned but not reached a whole. */
  readonly carry: Map<UtilityId, number>;

  /** Units the latest advance left unmet, per utility. */
  readonly lastUnmet: Map<UtilityId, number>;
}

/**
 * The municipal electricity and water network: supply capacity per
 * utility, outages that zero it, and the buildings that consume from it.
 *
 * The module owns the state; the caller drives it. A building is
 * registered with per-second consumption rates for each utility, and
 * `advance` moves simulated time forward: each building earns whole units
 * from its rates (fractional units carry into later advances), and the
 * network supplies them up to the capacity scaled by the advance's
 * duration, in registration order. Whatever supply cannot cover stays visible as unmet demand — it
 * is counted, never silently lost. A building whose latest advance left
 * any demand unmet is non-operational; restoring supply makes it
 * operational again on the next advance.
 *
 * Availability is derived, never stored: on each advance it is the
 * supplied-to-demanded fraction of that utility's demand, bounded to 1.
 * A full grid simulation — lines, loads balancing, pricing — is out of
 * scope; this network only tracks supply, consumption, and outages.
 *
 * Invariants: consumed and unmet amounts are whole units that only ever
 * increase through `advance`, and the whole units consumed plus the whole
 * units unmet equal the whole units demanded on every advance. Invalid
 * inputs — an empty id, an unknown utility, a negative or non-finite
 * capacity, rate, or duration — are refused without changing any state.
 */
export class UtilityNetwork {
  private readonly capacity = new Map<UtilityId, number>();
  private readonly supplied = new Map<UtilityId, number>();
  private readonly consumed = new Map<UtilityId, number>();
  private readonly unmet = new Map<UtilityId, number>();
  private readonly availability = new Map<UtilityId, number>();
  private readonly outages = new Map<UtilityId, UtilityOutage>();
  private readonly outageRecords: UtilityOutage[] = [];
  private readonly buildings = new Map<string, BuildingLedger>();

  constructor() {
    for (const utilityId of UTILITY_IDS) {
      this.capacity.set(utilityId, 0);
      this.supplied.set(utilityId, 0);
      this.consumed.set(utilityId, 0);
      this.unmet.set(utilityId, 0);
      this.availability.set(utilityId, 1);
    }
  }

  /**
   * Sets `utilityId`'s supply capacity, in units per simulated second.
   * An outage in progress keeps supply at zero even after the capacity
   * is set; `restoreSupply` ends the outage. A negative or non-finite
   * capacity is refused without changing any state.
   */
  setSupplyCapacity(utilityId: UtilityId, units: number): void {
    if (!isUtilityId(utilityId) || !Number.isFinite(units) || units < 0) {
      return;
    }
    this.capacity.set(utilityId, units);
    if (!this.outages.has(utilityId)) {
      this.supplied.set(utilityId, units);
    }
  }

  /**
   * Starts an outage of `utilityId` at simulated second `time`: supply
   * drops to zero until `restoreSupply`. An outage already in progress is
   * not restarted. A negative or non-finite time is refused without
   * changing any state.
   */
  triggerOutage(utilityId: UtilityId, time: number): void {
    if (!isUtilityId(utilityId) || !Number.isFinite(time) || time < 0) {
      return;
    }
    if (this.outages.has(utilityId)) {
      return;
    }
    const record: UtilityOutage = { utilityId, startedAt: time, endedAt: null };
    this.outages.set(utilityId, record);
    this.outageRecords.push(record);
    this.supplied.set(utilityId, 0);
  }

  /**
   * Ends `utilityId`'s outage at simulated second `time`: the recorded
   * outage closes and supply becomes the registered capacity again. An
   * outage that is not in progress is a no-op. A negative or non-finite
   * time is refused without changing any state.
   */
  restoreSupply(utilityId: UtilityId, time: number): void {
    if (!isUtilityId(utilityId) || !Number.isFinite(time) || time < 0) {
      return;
    }
    const outage = this.outages.get(utilityId);
    if (!outage) {
      return;
    }
    outage.endedAt = time;
    this.outages.delete(utilityId);
    this.supplied.set(utilityId, this.capacity.get(utilityId) ?? 0);
  }

  /**
   * Registers `buildingId` with its per-second consumption rates for
   * electricity and water. Registering replaces any previous registration
   * and its consumption history. A negative or non-finite rate is refused
   * without changing any state.
   */
  registerBuilding(buildingId: string, rates: BuildingRates): void {
    if (!isNonEmptyString(buildingId)) {
      return;
    }
    if (
      !rates ||
      !Number.isFinite(rates.electricity) ||
      rates.electricity < 0 ||
      !Number.isFinite(rates.water) ||
      rates.water < 0
    ) {
      return;
    }
    const ledger: BuildingLedger = {
      rates: {
        electricity: rates.electricity,
        water: rates.water,
      },
      consumed: new Map(),
      unmet: new Map(),
      carry: new Map(),
      lastUnmet: new Map(),
    };
    for (const utilityId of UTILITY_IDS) {
      ledger.consumed.set(utilityId, 0);
      ledger.unmet.set(utilityId, 0);
      ledger.carry.set(utilityId, 0);
      ledger.lastUnmet.set(utilityId, 0);
    }
    this.buildings.set(buildingId, ledger);
  }

  /**
   * Advances every registered building by `dtSeconds` of simulated time:
   * each building earns whole units from its rates and the network
   * supplies them up to the available capacity, in registration order.
   * Supply shortfalls become visible unmet demand and make the affected
   * buildings non-operational. A negative or non-finite duration is
   * refused without changing any state.
   */
  advance(dtSeconds: number): void {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) {
      return;
    }
    for (const utilityId of UTILITY_IDS) {
      // Capacity is a per-second rate, so the whole units an advance can
      // supply scale with its duration; fractions never enter the ledgers.
      let available = Math.floor(
        (this.capacity.get(utilityId) ?? 0) * dtSeconds
      );
      if (this.outages.has(utilityId)) {
        available = 0;
      }
      let demanded = 0;
      let supplied = 0;
      for (const ledger of this.buildings.values()) {
        const rate = ledger.rates[utilityId];
        const carry = (ledger.carry.get(utilityId) ?? 0) + rate * dtSeconds;
        const wholeUnits = Math.floor(carry);
        ledger.carry.set(utilityId, carry - wholeUnits);
        demanded += wholeUnits;
        const granted = Math.min(wholeUnits, available);
        available -= granted;
        supplied += granted;
        ledger.consumed.set(
          utilityId,
          (ledger.consumed.get(utilityId) ?? 0) + granted
        );
        ledger.unmet.set(
          utilityId,
          (ledger.unmet.get(utilityId) ?? 0) + (wholeUnits - granted)
        );
        ledger.lastUnmet.set(utilityId, wholeUnits - granted);
      }
      this.consumed.set(
        utilityId,
        (this.consumed.get(utilityId) ?? 0) + supplied
      );
      this.unmet.set(
        utilityId,
        (this.unmet.get(utilityId) ?? 0) + (demanded - supplied)
      );
      this.availability.set(
        utilityId,
        demanded === 0 ? 1 : Math.min(1, supplied / demanded)
      );
    }
  }

  /**
   * A read-only snapshot of `buildingId`'s utility state, or null when the
   * building is not registered. `operational` is false when the latest
   * advance left any of the building's demand unmet.
   */
  buildingOf(buildingId: string): BuildingUtilityState | null {
    const ledger = this.buildings.get(buildingId);
    if (!ledger) {
      return null;
    }
    const electricityLastUnmet = ledger.lastUnmet.get(ELECTRICITY) ?? 0;
    const waterLastUnmet = ledger.lastUnmet.get(WATER) ?? 0;
    return {
      buildingId,
      electricityPerSecond: ledger.rates.electricity,
      waterPerSecond: ledger.rates.water,
      electricityConsumed: ledger.consumed.get(ELECTRICITY) ?? 0,
      waterConsumed: ledger.consumed.get(WATER) ?? 0,
      electricityUnmet: ledger.unmet.get(ELECTRICITY) ?? 0,
      waterUnmet: ledger.unmet.get(WATER) ?? 0,
      operational: electricityLastUnmet === 0 && waterLastUnmet === 0,
    };
  }

  /** Read-only snapshots of every registered building, in registration order. */
  allBuildings(): readonly BuildingUtilityState[] {
    const states: BuildingUtilityState[] = [];
    for (const buildingId of this.buildings.keys()) {
      const state = this.buildingOf(buildingId);
      if (state) {
        states.push(state);
      }
    }
    return states;
  }

  /**
   * A read-only snapshot of `utilityId`'s supply state: capacity, what
   * can be supplied right now, cumulative consumption and unmet demand,
   * and the availability of the latest advance.
   */
  supplyOf(utilityId: UtilityId): UtilitySupplyState | null {
    if (!isUtilityId(utilityId) || !this.capacity.has(utilityId)) {
      return null;
    }
    return {
      utilityId,
      capacity: this.capacity.get(utilityId) ?? 0,
      available: this.supplied.get(utilityId) ?? 0,
      totalConsumed: this.consumed.get(utilityId) ?? 0,
      unmetDemand: this.unmet.get(utilityId) ?? 0,
      availability: this.availability.get(utilityId) ?? 1,
    };
  }

  /**
   * Every outage the network has recorded, oldest first. An outage still
   * in progress reads `endedAt` as null.
   */
  outageHistory(): readonly UtilityOutage[] {
    return this.outageRecords.slice();
  }
}
