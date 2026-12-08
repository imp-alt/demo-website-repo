import { WASTE } from "../../../core/types/index.js";
import type { ResourceId } from "../../../core/types/index.js";
import type {
  WasteContainerKind,
  WasteContainerState,
} from "../generation/index.js";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/**
 * The result of one deposit into a storage container: how many waste
 * units were accepted and how many were refused because the container
 * is full. Refused units are visible — they are counted, never silently
 * lost or stored later.
 */
export interface WasteStorageDepositResult {
  /** Units added to the container, bounded by the remaining capacity. */
  readonly accepted: number;

  /** Units dropped because the container was full. */
  readonly refused: number;
}

/**
 * A capacity-limited garbage ledger for one container: a building's
 * waste storage or a public bin. Only whole WASTE units ever enter the
 * ledger, and the accumulated total never exceeds the capacity: a
 * deposit is clamped at capacity and reports accepted versus refused
 * units, so over-capacity waste is visibly refused, never stored beyond
 * the limit.
 */
class StorageLedger {
  private units = 0;
  private refusedUnits = 0;

  constructor(
    readonly containerId: string,
    readonly kind: WasteContainerKind,
    readonly capacity: number
  ) {}

  /**
   * Adds `units` whole waste units to the container, clamped at
   * capacity. Returns the accepted and refused unit counts. A
   * negative or non-finite amount is refused without changing any
   * state.
   */
  deposit(units: number): WasteStorageDepositResult {
    if (!Number.isFinite(units) || units < 0) {
      return { accepted: 0, refused: 0 };
    }
    const free = this.capacity - this.units;
    const accepted = Math.min(units, free);
    const refused = units - accepted;
    this.units += accepted;
    this.refusedUnits += refused;
    return { accepted, refused };
  }

  /**
   * Removes up to `units` whole waste units, never below zero stored.
   * Returns the number of units actually removed.
   */
  withdraw(units: number): number {
    const removed = Math.min(units, this.units);
    this.units -= removed;
    return removed;
  }

  /** A read-only snapshot: a fresh contents copy per call. */
  snapshot(): WasteContainerState {
    const contents: Partial<Record<ResourceId, number>> = {};
    if (this.units > 0) {
      contents[WASTE] = this.units;
    }
    return {
      containerId: this.containerId,
      kind: this.kind,
      capacity: this.capacity,
      contents,
      total: this.units,
      refusedUnits: this.refusedUnits,
    };
  }
}

/**
 * Public bins and per-building waste storage: waste accumulates in
 * typed, capacity-limited containers that a caller can inspect.
 *
 * The module owns the state; the caller drives it. A building's waste
 * storage is registered against a building id and a public bin against
 * a bin id, each with a positive capacity; `deposit` adds whole waste
 * units to a registered container, clamped at capacity, and reports the
 * accepted versus refused units so no deposit is silently lost. Invalid
 * inputs — an empty id, a non-positive or non-finite capacity, a
 * negative or non-finite amount, an unknown container — are refused
 * without changing any state.
 *
 * Snapshots are read-only copies: mutating one never changes the
 * ledger, and later deposits never change an earlier snapshot.
 *
 * Removal is a bounded withdrawal: `withdraw` takes at most the
 * requested units from a container and returns the count actually
 * removed, so a caller can never take more than the container holds.
 * The collection loop that drives withdrawal lives in
 * `src/sim/waste/collection`.
 */
export class WasteStorageSystem {
  private readonly containers = new Map<string, StorageLedger>();

  /**
   * Registers the waste storage of the building identified by
   * `buildingId` with `capacity` whole units. A container id keeps the
   * ledger it was first created with: re-registering an existing
   * container changes nothing. Every invalid argument is refused
   * without changing any state.
   */
  registerBuildingStorage(buildingId: string, capacity: number): void {
    this.register(buildingId, "building-storage", capacity);
  }

  /**
   * Registers the public bin identified by `binId` with `capacity`
   * whole units. A container id keeps the ledger it was first created
   * with: re-registering an existing container changes nothing. Every
   * invalid argument is refused without changing any state.
   */
  registerPublicBin(binId: string, capacity: number): void {
    this.register(binId, "public-bin", capacity);
  }

  private register(
    containerId: string,
    kind: WasteContainerKind,
    capacity: number
  ): void {
    if (!isNonEmptyString(containerId)) {
      return;
    }
    if (!Number.isFinite(capacity) || capacity <= 0) {
      return;
    }
    if (this.containers.has(containerId)) {
      return;
    }
    this.containers.set(
      containerId,
      new StorageLedger(containerId, kind, capacity)
    );
  }

  /**
   * Adds `units` whole waste units to the container identified by
   * `containerId`, clamped at capacity. Returns the accepted and
   * refused unit counts, or null when the container is unknown or the
   * amount is negative or non-finite — a refused deposit changes no
   * state.
   */
  deposit(
    containerId: string,
    units: number
  ): WasteStorageDepositResult | null {
    if (!isNonEmptyString(containerId)) {
      return null;
    }
    if (!Number.isFinite(units) || units < 0) {
      return null;
    }
    const ledger = this.containers.get(containerId);
    return ledger ? ledger.deposit(units) : null;
  }

  /**
   * Removes up to `units` whole waste units from the container
   * identified by `containerId`, bounded by the amount actually
   * stored. Returns the units removed — 0 when the container is empty
   * — or null when the container is unknown or the amount is zero,
   * negative, or non-finite: a refused withdrawal changes no state.
   */
  withdraw(containerId: string, units: number): number | null {
    if (!isNonEmptyString(containerId)) {
      return null;
    }
    if (!Number.isFinite(units) || units <= 0) {
      return null;
    }
    const ledger = this.containers.get(containerId);
    return ledger ? ledger.withdraw(units) : null;
  }

  /**
   * A read-only snapshot of the waste storage of the building
   * identified by `buildingId`, or null when no building storage with
   * that id is registered.
   */
  storageOf(buildingId: string): WasteContainerState | null {
    return this.snapshotOf(buildingId, "building-storage");
  }

  /**
   * A read-only snapshot of the public bin identified by `binId`, or
   * null when no bin with that id is registered.
   */
  binOf(binId: string): WasteContainerState | null {
    return this.snapshotOf(binId, "public-bin");
  }

  private snapshotOf(
    containerId: string,
    kind: WasteContainerKind
  ): WasteContainerState | null {
    const ledger = this.containers.get(containerId);
    return ledger && ledger.kind === kind ? ledger.snapshot() : null;
  }

  /** The building ids of every registered waste storage, first-seen order. */
  listBuildingStorageIds(): readonly string[] {
    return this.listIdsOfKind("building-storage");
  }

  /** The bin ids of every registered public bin, first-seen order. */
  listPublicBinIds(): readonly string[] {
    return this.listIdsOfKind("public-bin");
  }

  private listIdsOfKind(kind: WasteContainerKind): readonly string[] {
    const ids: string[] = [];
    for (const ledger of this.containers.values()) {
      if (ledger.kind === kind) {
        ids.push(ledger.containerId);
      }
    }
    return ids;
  }
}
