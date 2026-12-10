import { ELECTRICITY, WATER } from "../../../core/types/index.js";
import type { UtilityId, UtilityNetwork } from "../utilities/index.js";
import type { WasteCollectionSystem } from "../../waste/collection/index.js";

/**
 * The kinds of municipal service this module can disrupt: waste
 * collection, or one of the two core utilities. A utility's identifier
 * is its resource id, so a service's kind doubles as the utility an
 * outage applies to.
 */
export type ServiceKind = "waste-collection" | UtilityId;

/**
 * One service disruption: which service was stopped, when it started,
 * and when it was restored. A disruption still in progress reads
 * `endedAt` as null.
 */
export interface ServiceDisruption {
  /** The disrupted service's identifier. */
  readonly serviceId: string;

  /** The service's kind, which decides the lever the disruption pulls. */
  readonly kind: ServiceKind;

  /** Simulated second the disruption started at. */
  readonly startedAt: number;

  /** Simulated second the service was restored; null while it lasts. */
  readonly endedAt: number | null;
}

/**
 * One registered service's live state, as a read-only snapshot. The
 * snapshot is a copy: reading it never changes the tracked state.
 */
export interface ServiceState {
  /** The service's identifier. */
  readonly serviceId: string;

  /** The service's kind. */
  readonly kind: ServiceKind;

  /**
   * True while a disruption of this service is in progress: its
   * kind's lever stays applied until the disruption is restored.
   */
  readonly disrupted: boolean;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isServiceKind(value: unknown): value is ServiceKind {
  return (
    value === "waste-collection" || value === ELECTRICITY || value === WATER
  );
}

/** The mutable registry entry one service keeps inside the system. */
interface ServiceLedger {
  kind: ServiceKind;

  /** The disruption in progress, or null while the service runs. */
  active: ServiceDisruption | null;
}

/**
 * Municipal service disruption: a registry of the city's named
 * services and the levers that stop and restart them.
 *
 * The module owns the registry; the caller drives it. A service is
 * registered with an identifier and a kind — waste collection or one
 * of the core utilities — and `disrupt`/`restore` apply and lift the
 * kind's lever on the systems the module is constructed with: waste
 * collection suspends the collection system it was given, and a
 * utility disruption goes through the utility network's own outage and
 * restore calls. The consequences propagate through those systems —
 * garbage piles up while collection is suspended, buildings lose their
 * supply during an outage — and restoring the service lets them
 * recover.
 *
 * Effects are per kind, not per service: the lever stays applied while
 * any service of that kind is disrupted and lifts only when the last
 * one is restored, so restoring one of several disrupted services of
 * the same kind cannot restart what the others still need stopped.
 *
 * Invariants: a record's `startedAt` never changes once written and
 * the history only ever grows; invalid inputs — an empty id, an
 * unknown kind, a negative or non-finite time — are refused without
 * changing any state; disrupting an already-disrupted service is a
 * no-op, and restoring a service that is not disrupted is a no-op.
 */
export class ServiceDisruptionSystem {
  private readonly collection: WasteCollectionSystem;
  private readonly utilities: UtilityNetwork;
  private readonly services = new Map<string, ServiceLedger>();
  private readonly disruptedByKind = new Map<ServiceKind, number>();
  private readonly disruptionRecords: ServiceDisruption[] = [];

  constructor(collection: WasteCollectionSystem, utilities: UtilityNetwork) {
    this.collection = collection;
    this.utilities = utilities;
  }

  /**
   * Registers `serviceId` with its `kind`. Registering replaces the
   * previous registration unless that service is mid-disruption, in
   * which case nothing changes. An empty id or an unknown kind is
   * refused without changing any state.
   */
  registerService(serviceId: string, kind: ServiceKind): void {
    if (!isNonEmptyString(serviceId) || !isServiceKind(kind)) {
      return;
    }
    const existing = this.services.get(serviceId);
    if (existing) {
      if (existing.active) {
        return;
      }
      existing.kind = kind;
      return;
    }
    this.services.set(serviceId, { kind, active: null });
  }

  /**
   * Starts a disruption of `serviceId` at simulated second `time`: the
   * kind's lever is applied — waste collection suspends, a utility's
   * supply drops to zero — and the disruption is recorded until
   * `restore`. A service that is already disrupted is not restarted. A
   * negative or non-finite time, or an unknown service, is refused
   * without changing any state.
   */
  disrupt(serviceId: string, time: number): void {
    if (!isNonEmptyString(serviceId) || !isFiniteNumber(time) || time < 0) {
      return;
    }
    const ledger = this.services.get(serviceId);
    if (!ledger || ledger.active) {
      return;
    }
    const record: ServiceDisruption = {
      serviceId,
      kind: ledger.kind,
      startedAt: time,
      endedAt: null,
    };
    ledger.active = record;
    this.disruptionRecords.push(record);
    const count = (this.disruptedByKind.get(ledger.kind) ?? 0) + 1;
    this.disruptedByKind.set(ledger.kind, count);
    if (count === 1) {
      this.applyLever(ledger.kind, time);
    }
  }

  /**
   * Ends `serviceId`'s disruption at simulated second `time`: the
   * recorded disruption closes and, when it was the last disrupted
   * service of its kind, the kind's lever is lifted. A service that is
   * not disrupted is a no-op. A negative or non-finite time, or an
   * unknown service, changes nothing.
   */
  restore(serviceId: string, time: number): void {
    if (!isNonEmptyString(serviceId) || !isFiniteNumber(time) || time < 0) {
      return;
    }
    const ledger = this.services.get(serviceId);
    if (!ledger || !ledger.active) {
      return;
    }
    ledger.active.endedAt = time;
    ledger.active = null;
    const count = (this.disruptedByKind.get(ledger.kind) ?? 0) - 1;
    this.disruptedByKind.set(ledger.kind, count);
    if (count === 0) {
      this.liftLever(ledger.kind, time);
    }
  }

  /**
   * A read-only snapshot of `serviceId`'s live state, or null when the
   * service is not registered.
   */
  serviceOf(serviceId: string): ServiceState | null {
    const ledger = this.services.get(serviceId);
    if (!ledger) {
      return null;
    }
    return {
      serviceId,
      kind: ledger.kind,
      disrupted: ledger.active !== null,
    };
  }

  /** Read-only snapshots of every registered service, in registration order. */
  allServices(): readonly ServiceState[] {
    const states: ServiceState[] = [];
    for (const serviceId of this.services.keys()) {
      const state = this.serviceOf(serviceId);
      if (state) {
        states.push(state);
      }
    }
    return states;
  }

  /**
   * Every disruption the registry has recorded, oldest first. A
   * disruption still in progress reads `endedAt` as null.
   */
  disruptionHistory(): readonly ServiceDisruption[] {
    return this.disruptionRecords.slice();
  }

  /** Applies `kind`'s lever at `time`; the first disruption of a kind pulls it. */
  private applyLever(kind: ServiceKind, time: number): void {
    if (kind === "waste-collection") {
      this.collection.suspend();
      return;
    }
    this.utilities.triggerOutage(kind, time);
  }

  /** Lifts `kind`'s lever at `time`; the last restoration of a kind lifts it. */
  private liftLever(kind: ServiceKind, time: number): void {
    if (kind === "waste-collection") {
      this.collection.resume();
      return;
    }
    this.utilities.restoreSupply(kind, time);
  }
}
