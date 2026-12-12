import type { Position } from "../../core/types/index.js";
import { railPathLength } from "./rail-graph.js";
import type {
  RailLine,
  RailRideState,
  RailStation,
  RailTrainOptions,
  RailTrainSnapshot,
  RailTrainState,
  RailTripChoice,
} from "./rail-types.js";

/** Snap tolerance for floating-point arrival checks, in world units. */
const EPSILON = 1e-9;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPosition(value: unknown): value is Position {
  return (
    typeof value === "object" &&
    value !== null &&
    isFiniteNumber((value as Position).x) &&
    isFiniteNumber((value as Position).y) &&
    isFiniteNumber((value as Position).z)
  );
}

/** One defined station, with a copied position the caller cannot mutate. */
interface StationRecord {
  readonly id: string;
  position: Position;
}

/** One defined line: its stations plus the oriented track of every leg. */
interface LineRecord {
  readonly lineId: string;
  readonly stationIds: readonly string[];
  /** legs[i] is the polyline between stationIds[i] and stationIds[i + 1]. */
  readonly legs: readonly (readonly Position[])[];
  readonly legLengths: readonly number[];
}

/** One registered train and its running state on its line. */
interface TrainRecord {
  readonly id: string;
  readonly lineId: string;
  readonly speed: number;
  readonly capacity: number;
  /** Index into the line's stations of the platform the train occupies. */
  stationIndex: number;
  /** +1 toward higher station indices, −1 toward lower ones. */
  direction: 1 | -1;
  /** Scheduled first departure, in simulated seconds since creation. */
  readonly firstDepartureAt: number;
  departed: boolean;
  /** The leg's points oriented along the direction of travel, once begun. */
  orientedLeg: Position[] | null;
  legLength: number;
  legDistance: number;
  /** Citizens aboard, in boarding order. */
  passengers: string[];
  position: Position;
  previousPosition: Position;
  state: RailTrainState;
}

/** One citizen's trip record; `trainId` tracks which train carries a rider. */
interface RideRecord {
  readonly citizenId: string;
  readonly lineId: string;
  readonly originStationId: string;
  readonly destinationStationId: string;
  phase: RailRideState["phase"];
  position: Position;
  trainId: string | null;
}

/**
 * Regional rail: stations anchored at settlements, lines over those
 * stations, and scheduled trains running the lines back and forth. Trains
 * move along their line's track polylines at train speed — off the road
 * network entirely, so the navigation graph stays untouched — and service
 * every station they reach: alighting riders first, then boarding waiting
 * citizens up to capacity. A full train skips boarding until space frees at
 * a later station.
 *
 * Scheduling is a headway grid: each train carries the simulated second of
 * its first departure, so registering a fleet spaced by a fixed headway
 * turns departures into a timetable. Between stations a train stops for one
 * advance call — the station-service window — then continues.
 *
 * A citizen chooses rail through `requestTrip`: rail is chosen when one line
 * serves both stations and, when the caller supplies an alternative trip
 * duration, the estimated rail trip is faster than that alternative. Any
 * other outcome is refused with a user-visible reason and no state changes.
 *
 * Deep scheduling beyond the headway grid is excluded: no dwell times past
 * the station-service window, no level crossings or signaling.
 *
 * Every snapshot method returns fresh read-only copies. Invalid inputs — an
 * empty id, a malformed position, line, or leg path, an unknown station or
 * line, a duplicate station or train id, a non-positive speed or non-integer
 * capacity, a negative first departure — are refused without changing any
 * state. Iteration order everywhere is insertion order, so identical input
 * always produces identical runs.
 */
export class RailSystem {
  private readonly stations = new Map<string, StationRecord>();
  private readonly lines = new Map<string, LineRecord>();
  private readonly trains = new Map<string, TrainRecord>();
  private readonly rides = new Map<string, RideRecord>();
  private elapsedSeconds = 0;

  /**
   * Defines `station`. Duplicate ids are refused — the first definition
   * wins — and malformed stations change nothing.
   */
  defineStation(station: RailStation): void {
    if (
      !station ||
      !isNonEmptyString(station.id) ||
      !isPosition(station.position)
    ) {
      return;
    }
    if (this.stations.has(station.id)) {
      return;
    }
    this.stations.set(station.id, {
      id: station.id,
      position: { ...station.position },
    });
  }

  /**
   * Defines `line`: an ordered list of at least two defined stations plus
   * optional per-leg track polylines. Each leg path must connect the two
   * stations it describes exactly; a wrong count, a malformed point, or an
   * endpoint off its station refuses the whole line. Redefining a line id
   * replaces the previous definition.
   */
  defineLine(line: RailLine): void {
    if (!line || !isNonEmptyString(line.lineId)) {
      return;
    }
    if (!Array.isArray(line.stationIds) || line.stationIds.length < 2) {
      return;
    }
    for (const stationId of line.stationIds) {
      if (!isNonEmptyString(stationId) || !this.stations.has(stationId)) {
        return;
      }
    }
    const legs: Position[][] = [];
    if (line.legPaths !== undefined) {
      if (
        !Array.isArray(line.legPaths) ||
        line.legPaths.length !== line.stationIds.length - 1
      ) {
        return;
      }
      for (let i = 0; i < line.legPaths.length; i++) {
        const path = line.legPaths[i];
        if (!Array.isArray(path) || path.length < 2) {
          return;
        }
        for (const point of path) {
          if (!isPosition(point)) {
            return;
          }
        }
        const start = this.stations.get(line.stationIds[i])!;
        const end = this.stations.get(line.stationIds[i + 1])!;
        const first = path[0];
        const last = path[path.length - 1];
        if (
          Math.hypot(first.x - start.position.x, first.z - start.position.z) >
            1e-6 ||
          Math.hypot(last.x - end.position.x, last.z - end.position.z) > 1e-6
        ) {
          return;
        }
        legs.push(path.map((point) => ({ ...point })));
      }
    } else {
      for (let i = 0; i + 1 < line.stationIds.length; i++) {
        const start = this.stations.get(line.stationIds[i])!;
        const end = this.stations.get(line.stationIds[i + 1])!;
        legs.push([{ ...start.position }, { ...end.position }]);
      }
    }
    this.lines.set(line.lineId, {
      lineId: line.lineId,
      stationIds: [...line.stationIds],
      legs,
      legLengths: legs.map((leg) => railPathLength(leg)),
    });
  }

  /**
   * Registers `trainId` to run `lineId` at `speed` units per simulated
   * second with room for `capacity` riders. The train starts at the
   * line's first station and waits there until its scheduled first
   * departure (`firstDepartureAt`, defaulting to 0 simulated seconds),
   * then shuttles the line back and forth. Invalid arguments, an unknown
   * line, and duplicate train ids are refused without changing any state.
   */
  registerTrain(
    trainId: string,
    lineId: string,
    options: RailTrainOptions
  ): void {
    if (!isNonEmptyString(trainId) || this.trains.has(trainId)) {
      return;
    }
    const line = this.lines.get(lineId);
    if (!line) {
      return;
    }
    if (!options || !isFiniteNumber(options.speed) || options.speed <= 0) {
      return;
    }
    if (
      !isFiniteNumber(options.capacity) ||
      !Number.isInteger(options.capacity) ||
      options.capacity <= 0
    ) {
      return;
    }
    const firstDepartureAt = options.firstDepartureAt ?? 0;
    if (!isFiniteNumber(firstDepartureAt) || firstDepartureAt < 0) {
      return;
    }

    const start = this.stations.get(line.stationIds[0])!;
    this.trains.set(trainId, {
      id: trainId,
      lineId,
      speed: options.speed,
      capacity: options.capacity,
      stationIndex: 0,
      direction: 1,
      firstDepartureAt,
      departed: false,
      orientedLeg: null,
      legLength: 0,
      legDistance: 0,
      passengers: [],
      position: { ...start.position },
      previousPosition: { ...start.position },
      state: "arrived",
    });
  }

  /**
   * Asks whether rail serves a trip from `originStationId` to
   * `destinationStationId` for `citizenId`. Rail is chosen when one line
   * serves both stations and — when `alternativeSeconds` gives the duration
   * of another mode — the estimated rail trip beats it. The citizen then
   * waits at the origin station until a train heading the right way arrives.
   * Any other outcome is refused with a user-visible reason and leaves
   * every record untouched.
   */
  requestTrip(
    citizenId: string,
    originStationId: string,
    destinationStationId: string,
    alternativeSeconds?: number
  ): RailTripChoice {
    if (!isNonEmptyString(citizenId)) {
      return refusal("citizen id must be a non-empty string");
    }
    if (
      !isNonEmptyString(originStationId) ||
      !this.stations.has(originStationId) ||
      !isNonEmptyString(destinationStationId) ||
      !this.stations.has(destinationStationId)
    ) {
      return refusal("unknown station");
    }
    if (originStationId === destinationStationId) {
      return refusal("origin and destination stations must differ");
    }
    if (
      alternativeSeconds !== undefined &&
      (!isFiniteNumber(alternativeSeconds) || alternativeSeconds < 0)
    ) {
      return refusal("alternative trip duration must be a non-negative number");
    }
    const existing = this.rides.get(citizenId);
    if (existing && existing.phase !== "completed") {
      return refusal("citizen already has a rail trip in progress");
    }

    const line = this.findLineServing(originStationId, destinationStationId);
    if (!line) {
      return refusal("no rail line serves both stations");
    }

    if (alternativeSeconds !== undefined) {
      const estimate = this.estimateTripSeconds(
        originStationId,
        destinationStationId
      );
      // With no train yet on the line the estimate is unavailable and the
      // gate passes: the schedule can still form around the request.
      if (estimate !== null && estimate >= alternativeSeconds) {
        return refusal("train is not faster than driving");
      }
    }

    this.rides.set(citizenId, {
      citizenId,
      lineId: line.lineId,
      originStationId,
      destinationStationId,
      phase: "waiting",
      position: { ...this.stations.get(originStationId)!.position },
      trainId: null,
    });
    return { chosen: true, lineId: line.lineId, reason: null };
  }

  /**
   * Advances the simulation by `dtSeconds`: trains move along their track
   * polylines at train speed, every arriving train alights and boards
   * riders up to capacity, and the next leg begins on the following advance
   * — the one-call station-service window. Riding citizens' positions follow
   * their train. A negative or non-finite duration changes nothing.
   */
  advance(dtSeconds: number): void {
    if (!isFiniteNumber(dtSeconds) || dtSeconds < 0) {
      return;
    }
    this.elapsedSeconds += dtSeconds;

    for (const train of this.trains.values()) {
      train.previousPosition = { ...train.position };
      this.stepTrain(train, dtSeconds);
    }

    for (const ride of this.rides.values()) {
      if (ride.phase !== "riding" || ride.trainId === null) {
        continue;
      }
      const train = this.trains.get(ride.trainId);
      if (train) {
        ride.position = { ...train.position };
      }
    }
  }

  /**
   * The render-side position of a train blended between tick positions at
   * `alpha`. Returns null for an unknown train or a non-finite alpha.
   */
  renderPosition(trainId: string, alpha: number): Position | null {
    if (!isNonEmptyString(trainId) || !isFiniteNumber(alpha)) {
      return null;
    }
    const train = this.trains.get(trainId);
    if (!train) {
      return null;
    }
    const t = Math.min(1, Math.max(0, alpha));
    return {
      x:
        train.previousPosition.x +
        (train.position.x - train.previousPosition.x) * t,
      y:
        train.previousPosition.y +
        (train.position.y - train.previousPosition.y) * t,
      z:
        train.previousPosition.z +
        (train.position.z - train.previousPosition.z) * t,
    };
  }

  /**
   * Rough lower bound on a rail trip between two stations on one line: the
   * wait until the next scheduled departure of a train standing at the
   * origin, plus the track distance at the slowest train's speed. Null when
   * no line serves the pair or no train runs that line yet.
   */
  estimateTripSeconds(
    originStationId: string,
    destinationStationId: string
  ): number | null {
    const line = this.findLineServing(originStationId, destinationStationId);
    if (!line) {
      return null;
    }
    const speeds: number[] = [];
    let originIndex = -1;
    let destinationIndex = -1;
    for (let i = 0; i < line.stationIds.length; i++) {
      if (line.stationIds[i] === originStationId) {
        originIndex = i;
      }
      if (line.stationIds[i] === destinationStationId) {
        destinationIndex = i;
      }
    }
    let distance = 0;
    const low = Math.min(originIndex, destinationIndex);
    const high = Math.max(originIndex, destinationIndex);
    for (let i = low; i < high; i++) {
      distance += line.legLengths[i];
    }
    let wait = 0;
    let seenTrain = false;
    for (const train of this.trains.values()) {
      if (train.lineId !== line.lineId) {
        continue;
      }
      seenTrain = true;
      speeds.push(train.speed);
      if (train.stationIndex === originIndex && !train.departed) {
        wait = Math.max(wait, train.firstDepartureAt - this.elapsedSeconds);
      }
    }
    if (!seenTrain) {
      return null;
    }
    return wait + distance / Math.min(...speeds);
  }

  /** True when one line serves both stations; false for unknown stations. */
  isConnected(stationIdA: string, stationIdB: string): boolean {
    if (
      !isNonEmptyString(stationIdA) ||
      !isNonEmptyString(stationIdB) ||
      !this.stations.has(stationIdA) ||
      !this.stations.has(stationIdB)
    ) {
      return false;
    }
    return this.findLineServing(stationIdA, stationIdB) !== null;
  }

  /** A read-only snapshot of `stationId`, or null when the station is unknown. */
  stationOf(stationId: string): RailStation | null {
    if (!isNonEmptyString(stationId)) {
      return null;
    }
    const station = this.stations.get(stationId);
    if (!station) {
      return null;
    }
    return { id: station.id, position: { ...station.position } };
  }

  /** The IDs of every defined station, in first-seen order. */
  listStationIds(): readonly string[] {
    return [...this.stations.keys()];
  }

  /** A read-only snapshot of `lineId`, or null when undefined. */
  lineOf(lineId: string): RailLine | null {
    if (!isNonEmptyString(lineId)) {
      return null;
    }
    const line = this.lines.get(lineId);
    if (!line) {
      return null;
    }
    return {
      lineId: line.lineId,
      stationIds: [...line.stationIds],
      legPaths: line.legs.map((leg) => leg.map((point) => ({ ...point }))),
    };
  }

  /** The IDs of every defined line, in first-seen order. */
  listLineIds(): readonly string[] {
    return [...this.lines.keys()];
  }

  /** A read-only snapshot of `trainId`, or null when not registered. */
  trainOf(trainId: string): RailTrainSnapshot | null {
    if (!isNonEmptyString(trainId)) {
      return null;
    }
    const train = this.trains.get(trainId);
    if (!train) {
      return null;
    }
    const line = this.lines.get(train.lineId)!;
    return {
      id: train.id,
      lineId: train.lineId,
      targetStationId: line.stationIds[train.stationIndex + train.direction],
      speed: train.speed,
      capacity: train.capacity,
      passengerIds: [...train.passengers],
      position: { ...train.position },
      previousPosition: { ...train.previousPosition },
      state: train.state,
    };
  }

  /** The IDs of every registered train, in first-seen order. */
  listTrainIds(): readonly string[] {
    return [...this.trains.keys()];
  }

  /** A read-only snapshot of `citizenId`'s latest trip, or null. */
  rideOf(citizenId: string): RailRideState | null {
    if (!isNonEmptyString(citizenId)) {
      return null;
    }
    const ride = this.rides.get(citizenId);
    if (!ride) {
      return null;
    }
    return {
      citizenId: ride.citizenId,
      lineId: ride.lineId,
      originStationId: ride.originStationId,
      destinationStationId: ride.destinationStationId,
      phase: ride.phase,
      position: { ...ride.position },
    };
  }

  /** The IDs of every citizen with a trip record, in first-seen order. */
  listRideCitizenIds(): readonly string[] {
    return [...this.rides.keys()];
  }

  /** Simulated seconds elapsed since the system was created. */
  elapsed(): number {
    return this.elapsedSeconds;
  }

  /** Moves one train through `dtSeconds`: scheduled departure, then travel. */
  private stepTrain(train: TrainRecord, dtSeconds: number): void {
    if (!train.departed) {
      if (this.elapsedSeconds < train.firstDepartureAt) {
        return;
      }
      train.departed = true;
      // A scheduled departure serves its platform first: riders waiting at
      // the origin board before the train pulls out.
      this.serviceStation(train, train.stationIndex);
    }
    train.state = "traveling";
    if (train.orientedLeg === null) {
      this.beginLeg(train);
    }

    let budget = train.speed * dtSeconds;
    while (budget > EPSILON) {
      const remaining = train.legLength - train.legDistance;
      if (budget < remaining - EPSILON) {
        train.legDistance += budget;
        budget = 0;
        break;
      }
      budget -= remaining;
      train.legDistance = train.legLength;
      this.placeOnLeg(train);
      this.arriveAtStation(train);
      // The station-service window consumes the rest of this advance; the
      // next leg begins on the following one.
      train.state = "arrived";
      return;
    }
    this.placeOnLeg(train);
  }

  /** Orients the next leg along the train's current direction. */
  private beginLeg(train: TrainRecord): void {
    const line = this.lines.get(train.lineId)!;
    const target = train.stationIndex + train.direction;
    const legIndex = Math.min(train.stationIndex, target);
    const base = line.legs[legIndex];
    train.orientedLeg = train.direction === 1 ? [...base] : [...base].reverse();
    train.legLength = line.legLengths[legIndex];
    train.legDistance = 0;
  }

  /** Lands the train at the end of its current leg and services the stop. */
  private arriveAtStation(train: TrainRecord): void {
    const line = this.lines.get(train.lineId)!;
    const nextIndex = train.stationIndex + train.direction;
    train.stationIndex = nextIndex;
    train.position = {
      ...this.stations.get(line.stationIds[nextIndex])!.position,
    };
    train.orientedLeg = null;
    // At a terminus the train changes ends before serving the platform: the
    // direction it will leave under decides who may board, not the one it
    // arrived under.
    if (
      nextIndex + train.direction < 0 ||
      nextIndex + train.direction >= line.stationIds.length
    ) {
      train.direction = (train.direction * -1) as 1 | -1;
    }
    this.serviceStation(train, nextIndex);
  }

  /**
   * Services the station at `stationIndex` for `train`: alights every rider
   * whose destination is that station, then boards waiting citizens whose
   * trip rides this line, originates there, and heads the train's current
   * direction — up to the train's capacity. A full train skips boarding
   * entirely; held riders board a later arrival once space frees.
   */
  private serviceStation(train: TrainRecord, stationIndex: number): void {
    const line = this.lines.get(train.lineId)!;
    const stationId = line.stationIds[stationIndex];
    const station = this.stations.get(stationId)!;

    train.passengers = train.passengers.filter((citizenId) => {
      const ride = this.rides.get(citizenId);
      if (ride && ride.destinationStationId === stationId) {
        ride.phase = "completed";
        ride.position = { ...station.position };
        ride.trainId = null;
        return false;
      }
      return true;
    });

    for (const ride of this.rides.values()) {
      if (train.passengers.length >= train.capacity) {
        break;
      }
      if (ride.phase !== "waiting") {
        continue;
      }
      if (ride.lineId !== train.lineId || ride.originStationId !== stationId) {
        continue;
      }
      const destinationIndex = line.stationIds.indexOf(
        ride.destinationStationId
      );
      if ((destinationIndex - stationIndex) * train.direction <= 0) {
        continue;
      }
      ride.phase = "riding";
      ride.trainId = train.id;
      ride.position = { ...train.position };
      train.passengers.push(ride.citizenId);
    }
  }

  /** Places the train's authoritative position along its oriented leg. */
  private placeOnLeg(train: TrainRecord): void {
    const points = train.orientedLeg;
    if (!points) {
      return;
    }
    let distance = train.legDistance;
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      const segment = Math.hypot(b.x - a.x, b.z - a.z);
      if (distance <= segment + EPSILON || i === points.length - 2) {
        const t = segment === 0 ? 0 : Math.min(1, distance / segment);
        train.position = {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          z: a.z + (b.z - a.z) * t,
        };
        return;
      }
      distance -= segment;
    }
  }

  /** The first line (insertion order) serving both stations, or null. */
  private findLineServing(
    stationIdA: string,
    stationIdB: string
  ): LineRecord | null {
    for (const line of this.lines.values()) {
      if (
        line.stationIds.includes(stationIdA) &&
        line.stationIds.includes(stationIdB)
      ) {
        return line;
      }
    }
    return null;
  }
}

/** Builds a refused trip choice with its user-visible reason. */
function refusal(reason: string): RailTripChoice {
  return { chosen: false, lineId: null, reason };
}
