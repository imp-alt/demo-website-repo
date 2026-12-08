import type { Building, Citizen } from "../../../core/types/index.js";
import { decideActivity } from "../../decision/index.js";
import type { Decision, DecisionContext } from "../../decision/index.js";
import type { OccupancyTracker } from "../../occupancy.js";
import type { ReservationLedger } from "../eat/index.js";

/**
 * Why an activity was interrupted. The reasons mirror the destination
 * failures the travel activity recovers from: the destination closed, is
 * full, or cannot be reached.
 */
export type CancellationReason =
  "destination-closed" | "destination-full" | "destination-unreachable";

/**
 * Everything an interrupted activity may hold on the citizen's behalf:
 * the citizen entity, the occupancy tracker, the world's buildings, the
 * seat ledger when the activity booked a restaurant seat, and the
 * interrupted destination.
 *
 * The target's `buildings` list must contain every building the citizen
 * could have entered through this cleanup's tracker: the open occupancy
 * record is resolved against it to find the exit point.
 */
export interface CancellationTarget {
  readonly citizen: Citizen;
  readonly tracker: OccupancyTracker;
  readonly buildings: readonly Building[];
  /** The ledger holding the citizen's seat, when the activity booked one. */
  readonly reservations?: ReservationLedger;
  /** The interrupted destination; null when the activity had none. */
  readonly destination: Building | null;
}

/**
 * What one cancellation actually freed, so the caller can observe the
 * cleanup instead of trusting it. Both flags are true only when this
 * call was the one that released the resource; a repeat cancel reports
 * false for both because the first cancel already freed them.
 */
export interface CancellationReport {
  readonly reason: CancellationReason;
  /** True when a ledger seat was freed by this cancel. */
  readonly seatReleased: boolean;
  /** True when an open occupancy record was closed by this cancel. */
  readonly occupancyClosed: boolean;
}

/**
 * Cancels an interrupted activity and releases everything it holds.
 *
 * The citizen's seat is freed at the interrupted destination, whether it
 * is still reserved (the citizen was walking) or occupied (the citizen
 * was dining): `ReservationLedger.release` frees either state and is a
 * no-op without a seat, so a cancel that holds no seat changes nothing.
 *
 * When the citizen is inside a building, the open occupancy record is
 * closed and the citizen is placed at that building's exit point — the
 * same convention every activity uses to end a stay — so the citizen is
 * never left "inside" a building they will not be in. The record's
 * building is resolved from the target's `buildings` list.
 *
 * Cancellation is idempotent: the resources are released exactly once,
 * by the first cancel; a repeat cancel is a no-op that reports false for
 * both flags.
 *
 * Invariant: the caller stops driving the interrupted activity and
 * discards it. Cleanup owns the resource release — the activity object
 * itself is not stopped from inside, and driving a cancelled activity
 * afterwards is the caller's mistake, not a second cleanup.
 */
export function cancelActivity(
  target: CancellationTarget,
  reason: CancellationReason,
  time: number
): CancellationReport {
  const { citizen, tracker, buildings, reservations, destination } = target;

  // The seat is held at the destination the citizen was directed to, in
  // either state; release frees it or reports that nothing was held.
  const seatReleased =
    reservations !== undefined && destination !== null
      ? reservations.release(citizen.id, destination)
      : false;

  // An open record means the citizen is inside; the record's building is
  // the one they are in, which may differ from the destination they were
  // walking to. Placing the citizen at that building's exit point keeps
  // the position exact for renderer and queries, as a normal finish does.
  let occupancyClosed = false;
  const record = tracker.getRecord(citizen.id);
  if (record !== null) {
    const building = buildings.find(
      (candidate) => candidate.id === record.buildingId
    );
    if (building !== undefined) {
      // The Citizen interface has readonly fields, so position updates
      // cast to the same mutable internal representation the activities
      // use.
      const mutableCitizen = citizen as { position: Citizen["position"] };
      mutableCitizen.position = { ...building.exitPoint };
      occupancyClosed = tracker.exitBuilding(citizen, building, time);
    }
  }

  return { reason, seatReleased, occupancyClosed };
}

/**
 * The citizen's next decision after an interruption, with the
 * interrupted destination excluded from the candidates so the re-decision
 * does not send the citizen straight back into the place that failed.
 *
 * Pure: the input context is never mutated — a filtered candidates array
 * is built for the decision call — and the decision itself comes from
 * `decideActivity`, so scoring, jitter, and inspectable reasons behave
 * exactly as any other decision. When no candidate remains that can host
 * the chosen activity, the destination is null and the citizen stays put,
 * the same contract as any other decision without a venue.
 */
export function redecideAfterCancellation(
  context: DecisionContext,
  interruptedBuildingId: string | null
): Decision {
  if (interruptedBuildingId === null) {
    return decideActivity(context);
  }
  const candidates = context.candidates.filter(
    (building) => building.id !== interruptedBuildingId
  );
  return decideActivity({ ...context, candidates });
}
