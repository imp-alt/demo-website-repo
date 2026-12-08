import type { WasteStorageSystem } from "../../waste/storage/index.js";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Cleanliness scale bounds: a district is fully clean at 100 and at its
 * dirtiest at 0. Cleanliness never leaves this range.
 */
const CLEANLINESS_MAX = 100;
const CLEANLINESS_MIN = 0;

/**
 * Cleanliness points a district loses per simulated second, per waste
 * unit its containers currently hold. The rate is a tuning constant:
 * the invariant is monotonicity — more held waste means a faster drop,
 * never a slower one.
 */
const DECAY_PER_WASTE_UNIT_PER_SECOND = 0.05;

/**
 * Cleanliness points a district recovers per simulated second while its
 * containers hold no waste. Recovery only runs on the clean side: a
 * district holding waste decays and never recovers, so collection is
 * what restores cleanliness — by withdrawing the waste that drives the
 * decay.
 */
const RECOVERY_PER_SECOND = 0.5;

/** The mutable per-district state the system tracks. */
interface District {
  readonly districtId: string;
  /** Waste container ids (building storage or public bin) in the district. */
  containerIds: string[];
  /** Current cleanliness, always within [CLEANLINESS_MIN, CLEANLINESS_MAX]. */
  cleanliness: number;
}

/**
 * One district's environmental cleanliness, as a read-only snapshot.
 *
 * The snapshot is a copy: `containerIds` is a fresh array per call,
 * so mutating it (through a loose cast) never changes the tracked
 * district, and later `advance` calls never change an earlier
 * snapshot. `cleanliness` is always within 0–100; `wasteHeld` is the
 * waste the district's containers currently hold in the storage system.
 */
export interface DistrictCleanlinessState {
  /** The district's identifier. */
  readonly districtId: string;

  /** Current cleanliness, bounded 0–100; 100 is fully clean. */
  readonly cleanliness: number;

  /** Waste units currently held by the district's containers. */
  readonly wasteHeld: number;

  /** The waste container ids (building storage or public bin) in the district. */
  readonly containerIds: readonly string[];
}

/**
 * Environmental cleanliness: a per-district metric that drops while the
 * district's waste containers hold garbage and recovers once collection
 * withdraws it.
 *
 * The module owns the state; the caller drives it. The waste itself
 * lives in the `WasteStorageSystem` the module is constructed with —
 * the same composition the collection system uses — and cleanliness is
 * derived from how much waste that storage currently holds in each
 * district's containers: it decays in proportion to the held waste and
 * recovers toward fully clean while the containers are empty, so
 * collection visibly raises the metric by emptying them.
 *
 * A district is a registered id with a list of waste container ids
 * (building storage or public bin). City cleanliness is the average of
 * every district's cleanliness; with no districts registered the city
 * is vacuously clean. A district with no containers holds no waste and
 * therefore stays fully clean.
 *
 * `advance(dtSeconds)` applies one step of decay or recovery to every
 * district, clamped at the scale bounds. Invalid inputs — an empty id,
 * a non-array or non-string container list, a negative or non-finite
 * duration — are refused without changing any state.
 *
 * Snapshots are read-only copies: mutating one never changes the
 * tracked state, and later `advance` calls never change an earlier
 * snapshot. The visual overlay is out of scope.
 */
export class CleanlinessSystem {
  private readonly storage: WasteStorageSystem;
  private readonly districts = new Map<string, District>();

  constructor(storage: WasteStorageSystem) {
    this.storage = storage;
  }

  /**
   * Registers `districtId` with the waste container ids in
   * `containerIds`. Re-registering an existing district replaces its
   * container list and keeps its current cleanliness. Every invalid
   * argument — an empty id, a non-array list, a list with a non-string
   * or empty entry — is refused without changing any state. A district
   * may hold an empty container list: with no containers it holds no
   * waste and stays fully clean.
   */
  registerDistrict(districtId: string, containerIds: readonly string[]): void {
    if (!isNonEmptyString(districtId)) {
      return;
    }
    if (!Array.isArray(containerIds)) {
      return;
    }
    for (const containerId of containerIds) {
      if (!isNonEmptyString(containerId)) {
        return;
      }
    }
    const existing = this.districts.get(districtId);
    if (existing) {
      existing.containerIds = [...containerIds];
      return;
    }
    this.districts.set(districtId, {
      districtId,
      containerIds: [...containerIds],
      cleanliness: CLEANLINESS_MAX,
    });
  }

  /**
   * Advances every district by `dtSeconds` of simulated time: a
   * district whose containers hold waste loses
   * `DECAY_PER_WASTE_UNIT_PER_SECOND × wasteHeld × dtSeconds`
   * cleanliness points, and a district whose containers are empty
   * recovers `RECOVERY_PER_SECOND × dtSeconds` toward fully clean.
   * Both directions are clamped at the scale bounds. A negative or
   * non-finite duration is refused without changing any state; a zero
   * duration changes nothing.
   */
  advance(dtSeconds: number): void {
    if (!isFiniteNumber(dtSeconds) || dtSeconds < 0) {
      return;
    }
    for (const district of this.districts.values()) {
      const wasteHeld = this.wasteHeldOf(district);
      if (wasteHeld > 0) {
        district.cleanliness = clamp(
          district.cleanliness -
            DECAY_PER_WASTE_UNIT_PER_SECOND * wasteHeld * dtSeconds
        );
      } else {
        district.cleanliness = clamp(
          district.cleanliness + RECOVERY_PER_SECOND * dtSeconds
        );
      }
    }
  }

  /**
   * The city's cleanliness: the average of every registered district's
   * cleanliness. With no districts registered the city is vacuously
   * clean.
   */
  cityCleanliness(): number {
    if (this.districts.size === 0) {
      return CLEANLINESS_MAX;
    }
    let sum = 0;
    for (const district of this.districts.values()) {
      sum += district.cleanliness;
    }
    return sum / this.districts.size;
  }

  /**
   * A read-only snapshot of `districtId`'s cleanliness, or null when
   * the district is not registered.
   */
  districtOf(districtId: string): DistrictCleanlinessState | null {
    const district = this.districts.get(districtId);
    if (!district) {
      return null;
    }
    return {
      districtId: district.districtId,
      cleanliness: district.cleanliness,
      wasteHeld: this.wasteHeldOf(district),
      containerIds: [...district.containerIds],
    };
  }

  /** The IDs of every registered district, in first-seen order. */
  listDistrictIds(): readonly string[] {
    return [...this.districts.keys()];
  }

  /** The waste units the district's containers currently hold. */
  private wasteHeldOf(district: District): number {
    let total = 0;
    for (const containerId of district.containerIds) {
      const container =
        this.storage.storageOf(containerId) ?? this.storage.binOf(containerId);
      if (container) {
        total += container.total;
      }
    }
    return total;
  }
}

/** Clamps a cleanliness value into the 0–100 scale. */
function clamp(value: number): number {
  return Math.min(CLEANLINESS_MAX, Math.max(CLEANLINESS_MIN, value));
}
