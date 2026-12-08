import type { Citizen } from "../../../core/types/index.js";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/**
 * One filled job: the citizen holds a position at a business, through a
 * vacancy that was posted and then filled.
 *
 * The snapshot is a copy: reading it never changes the tracked state.
 */
export interface EmploymentState {
  /** The employed citizen's identifier. */
  readonly citizenId: string;

  /** The business the citizen works for. */
  readonly businessId: string;

  /** The position the citizen fills. */
  readonly positionId: string;
}

/**
 * A position a vacancy was filled with, and the citizen that holds it.
 */
export interface FilledPosition {
  /** The position's identifier, as posted by the business. */
  readonly positionId: string;

  /** The citizen that filled the position. */
  readonly citizenId: string;
}

/**
 * One business's vacancies, as a read-only snapshot. The snapshot is a
 * copy: reading it never changes the tracked state, and later fills never
 * change an earlier snapshot.
 */
export interface VacancyState {
  /** The business's identifier. */
  readonly businessId: string;

  /** Position ids posted and not yet filled, in posting order. */
  readonly openPositions: readonly string[];

  /** Positions already filled, in fill order, with the citizen holding each. */
  readonly filledPositions: readonly FilledPosition[];
}

/**
 * The result of one job-seek attempt, so the outcome is observable instead
 * of trusted. When `filled` is true, `businessId` and `positionId` name
 * the vacancy the citizen took and `reason` is null; when it is false,
 * both ids are null and `reason` carries the user-visible reason the seek
 * filled nothing.
 */
export interface JobSeekReport {
  /** True when the seek filled an open vacancy. */
  readonly filled: boolean;

  /** The business whose vacancy was filled; null when nothing was filled. */
  readonly businessId: string | null;

  /** The position that was filled; null when nothing was filled. */
  readonly positionId: string | null;

  /** The reason the seek filled nothing; null when it filled a position. */
  readonly reason: string | null;
}

/**
 * The per-business vacancy ledger behind one snapshot. Open positions
 * keep posting order; a filled position leaves `open` and joins `filled`.
 */
interface VacancyLedger {
  readonly open: string[];
  readonly filled: FilledPosition[];
}

/**
 * Employment vacancies: businesses post open positions, unemployed
 * citizens seek work, and a seek fills the oldest open vacancy.
 *
 * The module owns the state; the caller drives it. A business becomes
 * known once it posts a vacancy through `openVacancy`, and a citizen
 * becomes employed once `seekJob` fills a vacancy for them — a citizen is
 * unemployed while they hold no employment record and carry no workplace
 * (`workBuildingId` null), the same signal the work activity resolves
 * against. Filling is first-come-first-served: the oldest open vacancy in
 * posting order wins, so outcomes are deterministic for a given posting
 * sequence.
 *
 * Invariants: a vacancy is filled exactly once — a filled position leaves
 * the open list and can never be taken again — and a citizen holds at
 * most one job, so a second seek for the same citizen reports employment
 * instead of taking another position. The citizen's workplace is assigned
 * through the same mutable-internal cast the finance and movement code
 * uses: the `Citizen` fields are readonly in type but the entity is not
 * frozen at runtime, and this class is the only place the cast for
 * `workBuildingId` lives. Invalid inputs — empty ids, a duplicate
 * position at one business — are refused without changing any state.
 */
export class EmploymentTracker {
  private readonly vacancies = new Map<string, VacancyLedger>();
  private readonly employment = new Map<string, EmploymentState>();

  /**
   * Posts one vacancy at `businessId` for `positionId`, appending it to
   * the business's open positions in posting order. Returns false — and
   * changes nothing — for an empty id or a position the business already
   * posted, open or filled, so a position is never opened twice.
   */
  openVacancy(businessId: string, positionId: string): boolean {
    if (!isNonEmptyString(businessId) || !isNonEmptyString(positionId)) {
      return false;
    }
    const ledger = this.vacancies.get(businessId);
    if (ledger === undefined) {
      this.vacancies.set(businessId, { open: [positionId], filled: [] });
      return true;
    }
    const known =
      ledger.open.includes(positionId) ||
      ledger.filled.some((filled) => filled.positionId === positionId);
    if (known) {
      return false;
    }
    ledger.open.push(positionId);
    return true;
  }

  /**
   * Job-seeks for `citizen`: fills the oldest open vacancy in posting
   * order, records the employment, and assigns the citizen's workplace to
   * the business — the assignment the work activity reads as
   * `workBuildingId`. An already-employed citizen (an employment record
   * or a workplace on the entity) and a citizen with no open vacancy to
   * take are refused without changing any state, and the report carries
   * the reason a person reads.
   */
  seekJob(citizen: Citizen): JobSeekReport {
    if (!citizen || !isNonEmptyString(citizen.id)) {
      return {
        filled: false,
        businessId: null,
        positionId: null,
        reason: "unknown citizen",
      };
    }
    if (this.employment.has(citizen.id) || citizen.workBuildingId !== null) {
      return {
        filled: false,
        businessId: null,
        positionId: null,
        reason: "already employed",
      };
    }
    for (const [businessId, ledger] of this.vacancies) {
      const positionId = ledger.open[0];
      if (positionId === undefined) {
        continue;
      }
      ledger.open.shift();
      ledger.filled.push({ positionId, citizenId: citizen.id });
      this.employment.set(citizen.id, {
        citizenId: citizen.id,
        businessId,
        positionId,
      });
      // The Citizen interface has readonly fields, so the workplace
      // assignment casts to the same mutable internal representation the
      // finance and movement code uses; this is the only site of the cast.
      const mutableCitizen = citizen as { workBuildingId: string | null };
      mutableCitizen.workBuildingId = businessId;
      return { filled: true, businessId, positionId, reason: null };
    }
    return {
      filled: false,
      businessId: null,
      positionId: null,
      reason: "no open vacancies",
    };
  }

  /**
   * A read-only snapshot of `citizenId`'s employment, or null when the
   * citizen holds no filled position.
   */
  employmentOf(citizenId: string): EmploymentState | null {
    const employment = this.employment.get(citizenId);
    return employment === undefined ? null : { ...employment };
  }

  /**
   * A read-only snapshot of `businessId`'s vacancies, or null when the
   * business has posted none.
   */
  vacancyStateOf(businessId: string): VacancyState | null {
    const ledger = this.vacancies.get(businessId);
    if (ledger === undefined) {
      return null;
    }
    return {
      businessId,
      openPositions: [...ledger.open],
      filledPositions: ledger.filled.map((filled) => ({ ...filled })),
    };
  }

  /** The IDs of every business that posted a vacancy, in first-seen order. */
  listBusinessIds(): readonly string[] {
    return [...this.vacancies.keys()];
  }

  /** The IDs of every employed citizen, in employment order. */
  listEmployedCitizenIds(): readonly string[] {
    return [...this.employment.keys()];
  }
}
