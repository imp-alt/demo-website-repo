import type { Building, Citizen, Position } from "../../../core/types/index.js";
import type { NavGraph } from "../../../nav/types.js";
import { findNearestNode } from "../../../nav/pathfinding.js";
import type { CitizenPersonality } from "../../citizen-types.js";
import type { NeedKey } from "../../needs/types.js";
import { resetMovement, updateCitizenMovement } from "../../movement.js";
import type { OccupancyTracker } from "../../occupancy.js";

/**
 * Distance (world units) within which a citizen counts as having reached
 * the destination's entry point. Movement snaps to graph nodes, so arrival
 * is exact in well-connected graphs; the threshold absorbs overshoot
 * between ticks where a node position differs slightly from the entry.
 */
const ARRIVAL_THRESHOLD = 0.75;

/**
 * The leisure kinds a citizen can pursue. Each kind relieves a distinct
 * mix of needs (see `NEEDS_RELIEVED_BY_KIND`); the decision catalog's
 * "leisure", "socialize", "visit-friend", and "rest" activities map onto
 * these kinds, and "walk" covers an outdoor stroll that ends at a park
 * or scenic spot rather than inside a venue.
 */
export type LeisureKind =
  "walk" | "park" | "socialize" | "visit-friend" | "rest";

/** Every leisure kind, in the deterministic tie-break order. */
export const LEISURE_KINDS: readonly LeisureKind[] = [
  "walk",
  "park",
  "socialize",
  "visit-friend",
  "rest",
];

/**
 * Upper bound of the seeded jitter added to every leisure score. The
 * jitter keeps two citizens with identical needs and personalities from
 * picking the same kind every time; it is derived deterministically from
 * (seed, decision index, kind), so the same inputs always yield the same
 * choice. The bound stays below a single strongly-favored bias so a
 * dominant personality trait still wins.
 */
const KIND_JITTER_MAX = 0.25;

/**
 * Upper bound of the seeded jitter in park scoring. Smaller than the kind
 * jitter: park choice is meant to be dominated by proximity and
 * attractiveness, with the jitter only spreading crowds across parks
 * whose base scores are close.
 */
const PARK_JITTER_MAX = 0.1;

/**
 * Personality-trait bias per leisure kind, per unit of the trait (0–1).
 * Sociability drives socializing and friend visits; adventurousness
 * drives parks and walks. Rest is driven by need urgency instead (see
 * `chooseLeisureKind`).
 */
const KIND_PERSONALITY_BIAS: Readonly<
  Record<LeisureKind, Partial<Record<keyof CitizenPersonality, number>>>
> = {
  walk: { adventurousness: 0.4 },
  park: { adventurousness: 0.6 },
  socialize: { sociability: 0.8 },
  "visit-friend": { sociability: 0.6 },
  rest: {},
};

/**
 * Need urgency multiplier per leisure kind: urgency of each relieved
 * need × this weight is added to the kind's score. Rest is instead
 * scored from energy and comfort urgency directly (fatigue), because
 * a tired citizen rests regardless of personality.
 */
const KIND_URGENCY_BIAS: Readonly<Record<LeisureKind, number>> = {
  walk: 0.8,
  park: 0.8,
  socialize: 0.8,
  "visit-friend": 0.8,
  rest: 0,
};

/** Rest scoring weights: energy urgency (fatigue) and comfort urgency. */
const REST_ENERGY_BIAS = 0.8;
const REST_COMFORT_BIAS = 0.4;

/**
 * Which needs each leisure kind relieves while it is being enjoyed.
 * Walks and park visits relieve the leisure need; socializing and
 * visiting a friend relieve the social need; resting relieves comfort
 * and energy. Social-relationship depth is excluded: visiting a friend
 * is a social visit, not a bond simulation.
 */
const NEEDS_RELIEVED_BY_KIND: Readonly<
  Record<LeisureKind, readonly NeedKey[]>
> = {
  walk: ["leisure"],
  park: ["leisure"],
  socialize: ["social"],
  "visit-friend": ["social"],
  rest: ["comfort", "energy"],
};

/** Default leisure duration in simulated seconds. */
export const DEFAULT_LEISURE_DURATION_SECONDS = 60;

/**
 * Default need relief while enjoying leisure, in need units per
 * simulated second. A citizen at full urgency (1.0) is relieved within
 * one leisure session's worth of simulated seconds; the value is tunable
 * and the activity depends only on the shape (rate + clamping).
 */
export const DEFAULT_LEISURE_RELIEF_RATE = 1 / 60;

/**
 * FNV-1a-style 32-bit hash over the string form of the jitter inputs.
 * Deterministic across runs and platforms (no Math.random, no Date);
 * the same approach the decision module uses for its jitter.
 */
function hashInputs(
  seed: number,
  decisionIndex: number,
  label: string
): number {
  const text = `${seed}:${decisionIndex}:${label}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32 PRNG: small, fast, and fully determined by its seed. */
function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Everything the leisure-kind selector reads. Pure input: needs absent
 * from the map count as zero urgency, and a missing personality means
 * the choice is driven by urgency and seeded jitter alone.
 */
export interface LeisureChoiceInput {
  /** Personality traits, or null for a citizen without traits. */
  readonly personality: CitizenPersonality | null;
  /** Current need urgency; absent needs count as 0 (satisfied). */
  readonly needs?: Readonly<Partial<Record<NeedKey, number>>>;
  /** Per-citizen seed driving deterministic variation. */
  readonly seed: number;
  /** Index of this choice within the citizen's decision stream. */
  readonly decisionIndex?: number;
}

/**
 * Choose the citizen's leisure kind: personality traits bias the kinds
 * they favor, need urgency pulls toward the kind that relieves it, and
 * seeded jitter keeps schedules varied across the population. Deterministic:
 * the same input always yields the same kind, and ties break by the fixed
 * `LEISURE_KINDS` order.
 */
export function chooseLeisureKind(input: LeisureChoiceInput): LeisureKind {
  const needs = input.needs ?? {};
  const decisionIndex = input.decisionIndex ?? 0;

  let bestKind: LeisureKind = LEISURE_KINDS[0];
  let bestScore = -Infinity;

  for (const kind of LEISURE_KINDS) {
    let score = 0;

    // Personality bias.
    const bias = KIND_PERSONALITY_BIAS[kind];
    if (input.personality) {
      for (const [trait, weight] of Object.entries(bias)) {
        score +=
          (weight ?? 0) *
          (input.personality[trait as keyof CitizenPersonality] ?? 0);
      }
    }

    if (kind === "rest") {
      // Fatigue: an urgent energy (or comfort) need drives rest.
      score += (needs.energy ?? 0) * REST_ENERGY_BIAS;
      score += (needs.comfort ?? 0) * REST_COMFORT_BIAS;
    } else {
      // Need urgency in the kind's relieved needs pulls toward it.
      for (const need of NEEDS_RELIEVED_BY_KIND[kind]) {
        score += (needs[need] ?? 0) * (KIND_URGENCY_BIAS[kind] ?? 0);
      }
    }

    const rand = mulberry32(
      hashInputs(input.seed, decisionIndex, `leisure:${kind}`)
    );
    score += rand() * KIND_JITTER_MAX;

    if (score > bestScore) {
      bestScore = score;
      bestKind = kind;
    }
  }

  return bestKind;
}

/**
 * A park or recreational spot a citizen may visit. Parks are modelled
 * as civic buildings with visitor capacity (the M1.15 recreational
 * facility shape); there is no separate "park" building type.
 */
export interface ParkCandidate {
  readonly id: string;
  readonly position: Position;
  /** Appeal of the park itself, 0 (dull) to 1 (marquee). */
  readonly attractiveness: number;
}

/** Weights for combining proximity and attractiveness in park scoring. */
export interface ParkScoringWeights {
  /** Weight on the proximity term; defaults to 1. */
  readonly proximity?: number;
  /** Weight on the attractiveness term; defaults to 1. */
  readonly attractiveness?: number;
}

/** Options for a park pick: scoring weights and the jitter seed. */
export interface ParkChoiceOptions {
  readonly weights?: ParkScoringWeights;
  /**
   * Seed for the small scoring jitter. Parks whose base scores are close
   * draw crowds from different seeds, so popularity differences emerge
   * instead of one park always winning; omit for a pure base-score pick.
   */
  readonly seed?: number;
}

/**
 * Capacity at which a park's attractiveness saturates at 1. Recreational
 * facilities are documented at roughly 40–150 visitor capacity, so a
 * capacity of 100 reads as a fully attractive park.
 */
const PARK_CAPACITY_REFERENCE = 100;

/**
 * Derives a park's attractiveness from its visitor capacity: 0 capacity
 * is not a park at all, and capacity grows attractiveness linearly up to
 * the reference capacity, then saturates at 1.
 */
export function attractivenessFromCapacity(capacity: number): number {
  if (capacity <= 0) {
    return 0;
  }
  return Math.min(1, capacity / PARK_CAPACITY_REFERENCE);
}

/**
 * Collects park candidates from world buildings: civic buildings with a
 * positive visitor capacity, the shape M1.15 recreational facilities
 * have. Their attractiveness comes from capacity.
 */
export function parkCandidatesFromBuildings(
  buildings: readonly Building[]
): readonly ParkCandidate[] {
  return buildings
    .filter((building) => building.type === "civic" && building.capacity > 0)
    .map((building) => ({
      id: building.id,
      position: building.position,
      attractiveness: attractivenessFromCapacity(building.capacity),
    }));
}

/**
 * Scores one park's appeal from `from`: a proximity term (closer parks
 * score higher, via 1 / (1 + distance)) plus the attractiveness term,
 * plus a small seeded jitter when a seed is given. Pure.
 */
export function scoreParkAppeal(
  candidate: ParkCandidate,
  from: Position,
  options: ParkChoiceOptions = {}
): number {
  const weights = options.weights ?? {};
  const proximityWeight = weights.proximity ?? 1;
  const attractivenessWeight = weights.attractiveness ?? 1;

  const dx = candidate.position.x - from.x;
  const dy = candidate.position.y - from.y;
  const dz = candidate.position.z - from.z;
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const proximity = 1 / (1 + distance);

  let score =
    proximityWeight * proximity +
    attractivenessWeight * candidate.attractiveness;

  if (options.seed !== undefined) {
    const rand = mulberry32(
      hashInputs(options.seed, 0, `park:${candidate.id}`)
    );
    score += rand() * PARK_JITTER_MAX;
  }

  return score;
}

/**
 * Picks the most appealing park for a citizen at `from`: highest score
 * wins, ties break by park id for determinism. Returns null when there
 * are no candidates.
 */
export function chooseParkDestination(
  candidates: readonly ParkCandidate[],
  from: Position,
  options: ParkChoiceOptions = {}
): string | null {
  let best: ParkCandidate | null = null;
  let bestScore = -Infinity;

  for (const candidate of candidates) {
    const score = scoreParkAppeal(candidate, from, options);
    const winsTie =
      score === bestScore && best !== null && candidate.id < best.id;
    if (score > bestScore || winsTie) {
      bestScore = score;
      best = candidate;
    }
  }

  return best?.id ?? null;
}

/** Lifecycle of a leisure activity. */
export type LeisurePhase = "walking-to-destination" | "enjoying" | "done";

/** Dependencies injected so the activity stays testable and graph-agnostic. */
export interface LeisureActivityDeps {
  /** Navigation graph the citizen walks on. */
  readonly navGraph: NavGraph;

  /** Occupancy tracker that receives the entry and exit records. */
  readonly tracker: OccupancyTracker;

  /** All buildings in the world; the destination is resolved from these. */
  readonly buildings: readonly Building[];

  /**
   * The building the citizen was directed to spend leisure at (the
   * decision's destination). Null, or an id that does not resolve,
   * leaves the activity inert.
   */
  readonly destinationId: string | null;

  /**
   * The leisure kind to pursue. When omitted, it is derived from the
   * citizen's personality, needs, and seed via `chooseLeisureKind`.
   */
  readonly kind?: LeisureKind | null;

  /** Personality traits, used to derive the kind when none is given. */
  readonly personality?: CitizenPersonality | null;

  /** Per-citizen seed for the derived kind's jitter. */
  readonly seed?: number;

  /** Index of this choice within the citizen's decision stream. */
  readonly decisionIndex?: number;

  /** Session length in simulated seconds after which the citizen leaves. */
  readonly durationSeconds?: number;

  /** Need units relieved per simulated second while enjoying. */
  readonly reliefRate?: number;

  /** Walk speed in world units per second; defaults to the movement speed. */
  readonly walkSpeed?: number;
}

/**
 * A citizen spending leisure time: walking to the destination, enjoying
 * the session there while the kind's needs relieve, and leaving at the
 * destination's exit point. Advance the activity from the tick loop with
 * `update`; the caller supplies the current simulation time.
 *
 * The citizen walks the navigation graph to the destination's entry point
 * (the same convention as the eat and sleep activities): on arrival the
 * citizen is recorded as occupied and stops moving; when the session ends
 * the citizen is placed at the destination's exit point and the exit is
 * recorded. Occupancy state lives in the tracker, never on the frozen
 * Citizen object.
 *
 * A citizen whose destination does not resolve is inert: no movement, no
 * occupancy, and no need relief.
 */
export class LeisureActivity {
  private phase: LeisurePhase;
  private readonly destination: Building | null;
  private readonly entryNodeId: string | null;
  private readonly kind: LeisureKind;
  private readonly duration: number;
  private readonly reliefRate: number;
  private sessionElapsed = 0;
  private readonly mutableCitizen: {
    position: Citizen["position"];
    needs: Record<string, number>;
  };

  constructor(
    private readonly citizen: Citizen,
    private readonly deps: LeisureActivityDeps
  ) {
    this.destination =
      deps.buildings.find((building) => building.id === deps.destinationId) ??
      null;
    this.kind =
      deps.kind ??
      chooseLeisureKind({
        personality: deps.personality ?? null,
        needs: this.citizen.needs,
        seed: deps.seed ?? 0,
        decisionIndex: deps.decisionIndex ?? 0,
      });
    this.duration = deps.durationSeconds ?? DEFAULT_LEISURE_DURATION_SECONDS;
    this.reliefRate = deps.reliefRate ?? DEFAULT_LEISURE_RELIEF_RATE;

    // The Citizen interface has readonly fields, so position and needs
    // updates cast to the same mutable internal representation the
    // movement and needs systems use.
    this.mutableCitizen = citizen as {
      position: Citizen["position"];
      needs: Record<string, number>;
    };

    if (this.destination === null) {
      // Inert from the start: no walk, no occupancy, no relief.
      this.phase = "done";
      this.entryNodeId = null;
      return;
    }

    this.entryNodeId = findNearestNode(
      deps.navGraph,
      this.destination.entryPoint
    );
    this.phase = "walking-to-destination";

    // Start from a clean route so the walk targets this destination's entry.
    resetMovement(citizen);
  }

  /** Current lifecycle phase. */
  get currentPhase(): LeisurePhase {
    return this.phase;
  }

  /** True while the citizen is enjoying the session at the destination. */
  get isEnjoying(): boolean {
    return this.phase === "enjoying";
  }

  /** The leisure kind this session pursues. */
  get currentKind(): LeisureKind {
    return this.kind;
  }

  /** The resolved destination building, or null when none resolves. */
  get destinationBuilding(): Building | null {
    return this.destination;
  }

  /**
   * Advances the activity by `dt` seconds at simulation time `time`.
   *
   * While walking, moves the citizen along the graph toward the entry node
   * and records entry on arrival. While enjoying, relieves the kind's
   * needs at the configured rate, clamped at 0, and leaves when the
   * session duration elapses: the citizen is placed at the destination's
   * exit point and the exit is recorded.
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
        // Entering means standing at the door: snap to the entry point so
        // the occupied citizen's position is exact for renderer and queries.
        this.mutableCitizen.position = { ...destination.entryPoint };
        this.deps.tracker.enterBuilding(this.citizen, destination, time);
        this.sessionElapsed = 0;
        this.phase = "enjoying";
      }
      return;
    }

    // Enjoying phase.
    this.sessionElapsed += dt;
    const needs = this.mutableCitizen.needs;
    for (const need of NEEDS_RELIEVED_BY_KIND[this.kind]) {
      const current = needs[need] ?? 0;
      needs[need] = Math.max(0, current - this.reliefRate * dt);
    }
    if (this.sessionElapsed >= this.duration) {
      this.mutableCitizen.position = { ...destination.exitPoint };
      this.deps.tracker.exitBuilding(this.citizen, destination, time);
      this.phase = "done";
    }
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

/** Convenience factory matching the activity's `leisureActivity` name. */
export function leisureActivity(
  citizen: Citizen,
  deps: LeisureActivityDeps
): LeisureActivity {
  return new LeisureActivity(citizen, deps);
}
