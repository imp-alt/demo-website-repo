import type { Building, Citizen } from "../../../core/types/index.js";
import type { NavGraph } from "../../../nav/types.js";
import { findNearestNode } from "../../../nav/pathfinding.js";
import { resetMovement, updateCitizenMovement } from "../../movement.js";
import type { OccupancyTracker } from "../../occupancy.js";
import { ReservationLedger } from "./reservations.js";

/**
 * Distance (world units) within which a citizen counts as having reached
 * the destination's entry point. Movement snaps to graph nodes, so arrival
 * is exact in well-connected graphs; the threshold absorbs overshoot
 * between ticks where a node position differs slightly from the entry.
 */
const ARRIVAL_THRESHOLD = 0.75;

/** Lifecycle of an eat activity. */
export type EatPhase = "walking-to-destination" | "eating" | "done";

/**
 * The per-citizen food pantry: how many food units each citizen keeps at
 * home. The eat module owns it — the Citizen entity stays frozen and the
 * pantry outlives individual activities, so stock set for one citizen is
 * the stock the next home-eat consumes.
 */
export class HomePantry {
  private readonly stock = new Map<string, number>();

  /** Seeds the pantry with `units` food for `citizenId`, replacing stock. */
  setStock(citizenId: string, units: number): void {
    this.stock.set(citizenId, Math.max(0, Math.floor(units)));
  }

  /** Food units the citizen has at home; 0 when the citizen is unknown. */
  foodUnits(citizenId: string): number {
    return this.stock.get(citizenId) ?? 0;
  }

  /**
   * Consumes one food unit for `citizenId`. Returns false — without
   * touching the stock — when the pantry is empty, so an empty pantry is
   * never driven negative.
   */
  consumeOne(citizenId: string): boolean {
    const units = this.stock.get(citizenId) ?? 0;
    if (units <= 0) {
      return false;
    }
    this.stock.set(citizenId, units - 1);
    return true;
  }
}

/**
 * Default hunger-need relief while eating, in need units per simulated
 * second. A citizen at full urgency (1.0) is relieved within one meal's
 * worth of simulated seconds; the value is tunable and the activity
 * depends only on the shape (rate + clamping), not on any particular
 * number.
 */
export const DEFAULT_HUNGER_RELIEF_RATE = 1 / 60;

/** Default meal length in simulated seconds. */
export const DEFAULT_MEAL_DURATION_SECONDS = 60;

/**
 * The service-availability gate a restaurant's ingredient stock answers
 * through. `ShortageTracker` (`src/sim/economy/shortage`) satisfies this
 * structurally, so the eat module never imports the shortage module: it
 * only needs a gate that reports whether the business can serve and
 * gives up one ingredient unit per served meal.
 */
export interface ShortageGate {
  /** True when `businessId` can serve right now. */
  isServing(businessId: string): boolean;
  /**
   * Removes one unit of `ingredient` at `businessId`. Returns false —
   * without touching the stock — when the ingredient is not stocked.
   */
  consume(businessId: string, ingredient: string): boolean;
}

/** Dependencies injected so the activity stays testable and graph-agnostic. */
export interface EatActivityDeps {
  /** Navigation graph the citizen walks on. */
  readonly navGraph: NavGraph;

  /** Occupancy tracker that receives the entry and exit records. */
  readonly tracker: OccupancyTracker;

  /** All buildings in the world; the destination is resolved from these. */
  readonly buildings: readonly Building[];

  /**
   * The building the citizen was directed to eat at (the decision's
   * destination). A residential destination matching the citizen's home
   * is the home path; any other host is the restaurant/cafe path.
   */
  readonly destinationId: string | null;

  /**
   * The shared seat ledger for restaurant and cafe dining. A fresh
   * ledger is created when omitted, which seats one citizen at a time;
   * callers modelling a shared restaurant pass one ledger for all of
   * their activities.
   */
  readonly reservations?: ReservationLedger;

  /** The citizen's home pantry; without one the home path is inert. */
  readonly pantry?: HomePantry;

  /**
   * The shortage gate that decides whether a restaurant can serve. When
   * supplied, a restaurant the gate reports as not serving is never
   * entered — no seat, no occupancy, no hunger relief — and a served
   * meal consumes one unit of `mealIngredient` through the gate, so
   * meals are bounded by ingredients. Without a gate the restaurant path
   * is bounded only by seats.
   */
  readonly shortage?: ShortageGate;

  /**
   * The ingredient one served restaurant meal consumes. Required for the
   * gate to bound meals by ingredients; without it the gate only gates
   * on `isServing`.
   */
  readonly mealIngredient?: string;

  /**
   * Candidate restaurants the citizen can be directed to when the
   * destination cannot serve (out of ingredients). The citizen seeks the
   * first candidate that is serving, the same adaptation the shop
   * activity makes among its store candidates.
   */
  readonly alternatives?: readonly Building[];

  /** Hunger need units relieved per simulated second while eating. */
  readonly hungerReliefRate?: number;

  /** Meal length in simulated seconds after which the citizen leaves. */
  readonly mealDurationSeconds?: number;

  /** Walk speed in world units per second; defaults to the movement speed. */
  readonly walkSpeed?: number;
}

/**
 * Where the citizen eats: at home (from the pantry) or at a restaurant
 * or cafe (from a reserved seat).
 */
export type EatPath = "home" | "restaurant";

/**
 * A citizen eating a meal, at home or at a restaurant, with the hunger
 * need relieved while eating. Advance the activity from the tick loop
 * with `update`; the caller supplies the current simulation time.
 *
 * The citizen walks the navigation graph to the destination's entry point
 * (the same convention as the enter-building activity): on arrival the
 * citizen is recorded as occupied and stops moving; when the meal ends
 * the citizen is placed at the destination's exit point and the exit is
 * recorded. Occupancy state lives in the tracker, never on the frozen
 * Citizen object.
 *
 * Path rules, invariants the rest of the sim relies on:
 * - The home path consumes exactly one pantry unit and grants no hunger
 *   relief without it; an empty pantry leaves the activity inert.
 * - The restaurant path holds a reserved seat from the moment the walk
 *   starts; dining consumes that reservation and the seat is released on
 *   exit. A restaurant at capacity never seats the citizen, so the
 *   activity stays inert instead of fabricating capacity.
 * - With a shortage gate, a restaurant the gate reports as not serving
 *   is never entered — the check runs before the walk starts and again on
 *   arrival, because stock can drain while the citizen walks — and the
 *   citizen seeks the first alternative that is serving instead, or ends
 *   inert when none can. A served meal consumes one ingredient unit.
 */
export class EatActivity {
  private phase: EatPhase;
  private destination: Building | null;
  private readonly entryNodeId: string | null;
  private readonly path: EatPath | null;
  private readonly reservations: ReservationLedger;
  private readonly reliefRate: number;
  private readonly mealDuration: number;
  private mealElapsed = 0;
  private readonly mutableCitizen: {
    position: Citizen["position"];
    needs: Record<string, number>;
  };

  constructor(
    private readonly citizen: Citizen,
    private readonly deps: EatActivityDeps
  ) {
    this.destination =
      deps.buildings.find((building) => building.id === deps.destinationId) ??
      null;
    this.reservations = deps.reservations ?? new ReservationLedger();
    this.reliefRate = deps.hungerReliefRate ?? DEFAULT_HUNGER_RELIEF_RATE;
    this.mealDuration =
      deps.mealDurationSeconds ?? DEFAULT_MEAL_DURATION_SECONDS;

    this.path =
      this.destination === null ? null : this.resolvePath(this.destination);

    // The Citizen interface has readonly fields, so position and needs
    // updates cast to the same mutable internal representation the
    // movement and needs systems use.
    this.mutableCitizen = citizen as {
      position: Citizen["position"];
      needs: Record<string, number>;
    };

    if (this.path === null || !this.canEat(this.path)) {
      // Inert from the start: no walk, no occupancy, no hunger relief.
      this.phase = "done";
      this.entryNodeId = null;
      return;
    }

    // A restaurant the shortage gate reports as out of ingredients is
    // never entered: seek a serving alternative before any seat is
    // booked, or end inert when none can serve.
    if (
      this.path === "restaurant" &&
      !this.canServeRestaurant(this.destination!)
    ) {
      const alternative = this.findAlternative(this.destination!);
      if (alternative === null) {
        this.phase = "done";
        this.entryNodeId = null;
        return;
      }
      this.destination = alternative;
      this.path = this.resolvePath(alternative);
    }

    this.entryNodeId = findNearestNode(
      deps.navGraph,
      this.destination!.entryPoint
    );
    this.phase = "walking-to-destination";

    // The restaurant seat is booked before entry, so a full restaurant
    // is discovered before the citizen starts walking.
    if (this.path === "restaurant") {
      if (!this.reservations.reserve(citizen.id, this.destination!)) {
        this.phase = "done";
        this.entryNodeId = null;
      }
    }

    // Start from a clean route so the walk targets this destination's entry.
    resetMovement(citizen);
  }

  /** Current lifecycle phase. */
  get currentPhase(): EatPhase {
    return this.phase;
  }

  /** True while the citizen is eating. */
  get isEating(): boolean {
    return this.phase === "eating";
  }

  /** True when the destination matches the citizen's home (home path). */
  get isHomeMeal(): boolean {
    return this.path === "home";
  }

  /** True when the citizen eats at a restaurant or cafe. */
  get isRestaurantMeal(): boolean {
    return this.path === "restaurant";
  }

  /** The resolved destination building, or null when none resolves. */
  get destinationBuilding(): Building | null {
    return this.destination;
  }

  /** The seat ledger the activity records reservations against. */
  get ledger(): ReservationLedger {
    return this.reservations;
  }

  /**
   * Advances the activity by `dt` seconds at simulation time `time`.
   *
   * While walking, moves the citizen along the graph toward the entry node
   * and records entry on arrival. While eating, consumes the pantry unit
   * (home) or the reserved seat (restaurant), relieves the hunger need at
   * the configured rate, clamped at 0, and leaves when the meal duration
   * elapses: the citizen is placed at the destination's exit point, the
   * exit is recorded, and any reserved seat is released.
   */
  update(dt: number, time: number): void {
    const destination = this.destination;
    if (destination === null || this.phase === "done") {
      return;
    }

    if (this.phase === "walking-to-destination") {
      if (this.entryNodeId !== null) {
        updateCitizenMovement(
          this.citizen,
          this.deps.navGraph,
          dt,
          this.entryNodeId,
          this.deps.walkSpeed
        );
      }
      if (this.distanceToEntry(destination) <= ARRIVAL_THRESHOLD) {
        if (this.path === "home" && !this.canEat("home")) {
          // The pantry drained while the citizen walked: no entry record
          // is created, because the citizen never got to eat.
          this.phase = "done";
          return;
        }
        if (this.path === "restaurant" && !this.canServeArrival(destination)) {
          // Ingredients ran out while the citizen walked: the held seat
          // is released and the citizen seeks an alternative or ends
          // inert, without an entry record.
          this.seekAlternative(destination);
          return;
        }
        // Entering means standing at the door: snap to the entry point so
        // the occupied citizen's position is exact for renderer and queries.
        this.mutableCitizen.position = { ...destination.entryPoint };
        this.deps.tracker.enterBuilding(this.citizen, destination, time);
        this.startMeal();
      }
      return;
    }

    // Eating phase.
    this.mealElapsed += dt;
    const needs = this.mutableCitizen.needs;
    const hunger = needs.hunger ?? 0;
    needs.hunger = Math.max(0, hunger - this.reliefRate * dt);
    if (this.mealElapsed >= this.mealDuration) {
      this.finishMeal(destination, time);
    }
  }

  private resolvePath(destination: Building): EatPath {
    if (
      destination.type === "residential" &&
      destination.id === this.citizen.homeBuildingId
    ) {
      return "home";
    }
    return "restaurant";
  }

  /** True when the shortage gate reports the restaurant able to serve. */
  private canServeRestaurant(restaurant: Building): boolean {
    return (
      this.deps.shortage === undefined ||
      this.deps.shortage.isServing(restaurant.id)
    );
  }

  /**
   * Verifies the arriving citizen can be served at the restaurant: the
   * gate must report it serving, and when a meal ingredient is
   * configured one unit is consumed here — at the moment the meal is
   * served — so a citizen is never recorded inside without having eaten.
   * Returns false when the restaurant cannot serve, leaving the caller
   * to seek an alternative or end inert.
   */
  private canServeArrival(restaurant: Building): boolean {
    const shortage = this.deps.shortage;
    if (shortage === undefined) {
      return true;
    }
    if (!shortage.isServing(restaurant.id)) {
      return false;
    }
    const ingredient = this.deps.mealIngredient;
    if (ingredient === undefined) {
      return true;
    }
    return shortage.consume(restaurant.id, ingredient);
  }

  /** The first alternative restaurant that can serve; null when none. */
  private findAlternative(from: Building): Building | null {
    const alternatives = this.deps.alternatives ?? [];
    return (
      alternatives.find(
        (candidate) =>
          candidate.id !== from.id &&
          this.resolvePath(candidate) === "restaurant" &&
          this.canServeRestaurant(candidate)
      ) ?? null
    );
  }

  /**
   * Releases the seat held at `from` and points the citizen at the first
   * alternative that can serve; the activity ends inert when none can.
   */
  private seekAlternative(from: Building): void {
    this.reservations.release(this.citizen.id, from);
    const alternative = this.findAlternative(from);
    if (alternative === null) {
      this.phase = "done";
      this.entryNodeId = null;
      return;
    }
    this.destination = alternative;
    this.path = this.resolvePath(alternative);
    this.entryNodeId = findNearestNode(
      this.deps.navGraph,
      alternative.entryPoint
    );
    // Start from a clean route so the walk targets the new destination.
    resetMovement(this.citizen);
    if (
      this.path === "restaurant" &&
      !this.reservations.reserve(this.citizen.id, alternative)
    ) {
      this.phase = "done";
      this.entryNodeId = null;
    }
  }

  /** True when this path can grant hunger relief right now. */
  private canEat(path: EatPath): boolean {
    if (path === "home") {
      return (
        this.deps.pantry !== undefined &&
        this.deps.pantry.foodUnits(this.citizen.id) > 0
      );
    }
    return true;
  }

  private startMeal(): void {
    if (this.path === "home") {
      // Consume the pantry unit when the meal starts, not when it ends.
      // Arrival already verified the pantry is not empty, so the unit is
      // available; a failed consume here would leave the citizen inside
      // without having eaten, which the path rules forbid.
      this.deps.pantry!.consumeOne(this.citizen.id);
    } else {
      this.reservations.consume(this.citizen.id, this.destination!);
      // The meal ingredient was consumed on arrival, together with the
      // service check, so the citizen is never inside without having
      // eaten.
    }
    this.mealElapsed = 0;
    this.phase = "eating";
  }

  private finishMeal(destination: Building, time: number): void {
    this.mutableCitizen.position = { ...destination.exitPoint };
    this.deps.tracker.exitBuilding(this.citizen, destination, time);
    if (this.path === "restaurant") {
      this.reservations.release(this.citizen.id, destination);
    }
    this.phase = "done";
  }

  private distanceToEntry(destination: Building): number {
    const entry = destination.entryPoint;
    const pos = this.mutableCitizen.position;
    const dx = pos.x - entry.x;
    const dy = pos.y - entry.y;
    const dz = pos.z - entry.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
}

/** Convenience factory matching the activity's `eatActivity` name. */
export function eatActivity(
  citizen: Citizen,
  deps: EatActivityDeps
): EatActivity {
  return new EatActivity(citizen, deps);
}
