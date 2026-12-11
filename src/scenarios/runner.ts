import type { Position } from "../core/types/index.js";
import type { TickId } from "../sim/clock/index.js";
import type { LiveWorld } from "../sim/live-world.js";
import {
  MAX_TIMELINE_ROWS,
  SCENARIO_SECONDS_PER_DAY,
  type Scenario,
  type ScenarioContext,
  type ScenarioObservation,
  type ScenarioRunStatus,
} from "./types.js";

/**
 * Hour-of-day state for one run: the scenario's clock advances by a fixed
 * slice per tick, so a simulated day spans {@link SCENARIO_SECONDS_PER_DAY}
 * real seconds and every observation lands on a deterministic hour.
 */
class ScenarioHours {
  private hourOfDay: number;

  constructor(
    startHour: number,
    private readonly hoursPerTick: number
  ) {
    this.hourOfDay = normalizeHour(startHour);
  }

  get hour(): number {
    return this.hourOfDay;
  }

  /** Moves the hour forward exactly one tick's worth of scenario time. */
  advance(): void {
    this.hourOfDay = normalizeHour(this.hourOfDay + this.hoursPerTick);
  }

  setStart(hour: number): void {
    this.hourOfDay = normalizeHour(hour);
  }
}

function normalizeHour(hour: number): number {
  return ((hour % 24) + 24) % 24;
}

/** Camera stand-in for tick stepping: the city's building centroid. */
function cityCentre(buildings: readonly { position: Position }[]): Position {
  if (buildings.length === 0) {
    return { x: 0, y: 0, z: 0 };
  }
  let x = 0;
  let y = 0;
  let z = 0;
  for (const building of buildings) {
    x += building.position.x;
    y += building.position.y;
    z += building.position.z;
  }
  return {
    x: x / buildings.length,
    y: y / buildings.length,
    z: z / buildings.length,
  };
}

/** Everything a view or test reads from one runner at one moment. */
export interface ScenarioRunnerSnapshot {
  readonly status: ScenarioRunStatus;
  readonly scenarioId: string | null;
  readonly hour: number;
  readonly tick: TickId;
  readonly observations: readonly ScenarioObservation[];
}

/**
 * Drives one demonstration scenario over a shared {@link LiveWorld}: it
 * pins the scenario hour, applies the scenario's setup once, then steps the
 * world exactly once per clock tick while recording the scenario's narrated
 * observations into a bounded timeline. Headless — no DOM, no three.js —
 * mirroring the Simulation Laboratory driver's conventions: the runner owns
 * no simulation mechanics and never builds a competing world. Only one
 * runner may subscribe to a given clock, since every subscription would
 * multiply the world's steps.
 */
export class ScenarioRunner {
  private readonly world: LiveWorld;
  private readonly cameraPosition: Position;
  private readonly hours: ScenarioHours;
  private readonly unsubscribeTick: () => void;
  private scenario: Scenario | null = null;
  private currentStatus: ScenarioRunStatus = "idle";
  private elapsedTicks = 0;
  private recordedObservations: ScenarioObservation[] = [];

  constructor(world: LiveWorld) {
    this.world = world;
    this.cameraPosition = cityCentre(world.scaleWorld.buildings);
    const hoursPerTick = (world.tickSeconds / SCENARIO_SECONDS_PER_DAY) * 24;
    this.hours = new ScenarioHours(0, hoursPerTick);
    this.unsubscribeTick = world.clock.onTick((tick) => this.onTick(tick));
  }

  get status(): ScenarioRunStatus {
    return this.currentStatus;
  }

  get scenarioId(): string | null {
    return this.scenario?.id ?? null;
  }

  /** Current hour of day [0, 24) of the active or last run. */
  get hour(): number {
    return this.hours.hour;
  }

  /** The recorded timeline, oldest first, within its bound. */
  get observations(): readonly ScenarioObservation[] {
    return this.recordedObservations;
  }

  snapshot(): ScenarioRunnerSnapshot {
    return {
      status: this.currentStatus,
      scenarioId: this.scenarioId,
      hour: this.hours.hour,
      tick: this.world.clock.currentTick,
      observations: [...this.recordedObservations],
    };
  }

  /**
   * Begins a run: prior observations are discarded, the scenario hour is
   * pinned to the scenario's opening hour, the setup hook manipulates the
   * world once, and a baseline observation records where things stand
   * before the first tick. Ticks recorded afterwards belong to this run
   * until its budget is spent or {@link stop} is called.
   */
  start(scenario: Scenario): void {
    this.scenario = scenario;
    this.currentStatus = "running";
    this.elapsedTicks = 0;
    this.recordedObservations = [];
    this.hours.setStart(scenario.startHour);
    const context = this.context(this.world.clock.currentTick, 0);
    scenario.setup?.(context);
    this.append(context, scenario.observe(context));
  }

  /** Ends the active run without discarding its recorded timeline. */
  stop(): void {
    this.currentStatus = "idle";
    this.scenario = null;
  }

  /** Detaches from the shared clock; later ticks never step the world. */
  destroy(): void {
    this.unsubscribeTick();
    this.stop();
  }

  private onTick(tick: TickId): void {
    if (this.currentStatus !== "running" || this.scenario === null) {
      return;
    }
    // One clock tick steps the shared world exactly once, under the hour
    // this run pinned; only one runner may subscribe to a given clock.
    this.hours.advance();
    this.world.stepTick(tick, this.hours.hour, this.cameraPosition);
    this.elapsedTicks += 1;
    const context = this.context(tick, this.elapsedTicks);
    this.append(context, this.scenario.observe(context));
    if (this.elapsedTicks >= this.scenario.tickBudget) {
      this.currentStatus = "completed";
    }
  }

  private context(tick: TickId, elapsedTicks: number): ScenarioContext {
    const scenario = this.scenario;
    const hoursPerTick =
      (this.world.tickSeconds / SCENARIO_SECONDS_PER_DAY) * 24;
    const startHour = scenario?.startHour ?? this.hours.hour;
    return {
      world: this.world,
      tick,
      elapsedTicks,
      hour: this.hours.hour,
      hoursElapsed: normalizeHour(startHour) + elapsedTicks * hoursPerTick,
      nowSeconds: tick * this.world.tickSeconds,
    };
  }

  private append(context: ScenarioContext, lines: readonly string[]): void {
    for (const text of lines) {
      this.recordedObservations.push({
        tick: context.tick,
        hour: context.hour,
        text,
      });
    }
    if (this.recordedObservations.length > MAX_TIMELINE_ROWS) {
      this.recordedObservations.splice(
        0,
        this.recordedObservations.length - MAX_TIMELINE_ROWS
      );
    }
  }
}
