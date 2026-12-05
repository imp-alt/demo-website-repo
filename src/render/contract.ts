import type {
  Building,
  Citizen,
  Position,
  Resource,
  Tick,
} from "../core/types/index.js";
import type { ClockState, TickId } from "../sim/clock/index.js";

/**
 * A snapshot of the entire simulation world at a given tick.
 *
 * The renderer receives a WorldSnapshot each frame and maps it to
 * render entities. The snapshot is a read-only representation of
 * simulation truth — the renderer must not mutate it.
 */
export interface WorldSnapshot {
  /** The simulation tick this snapshot represents. */
  readonly tick: Tick;

  /** All citizens currently in the simulation. */
  readonly citizens: readonly Citizen[];

  /** All buildings currently placed in the world. */
  readonly buildings: readonly Building[];

  /** All tracked resource stocks. */
  readonly resources: readonly Resource[];

  /** Current clock state (running or paused). */
  readonly clockState: ClockState;

  /** Current tick identifier from the simulation clock. */
  readonly tickId: TickId;
}

/**
 * A render entity — the visual representation of a simulation entity.
 *
 * Each render entity carries the transform data needed by the 3D scene
 * (position, rotation, scale) plus a visibility flag so the renderer
 * can cull entities that should not be drawn.
 */
export interface RenderEntity {
  /** Unique identifier matching the simulation entity's id. */
  readonly id: string;

  /** The kind of entity (e.g. "citizen", "building", "vehicle"). */
  readonly type: string;

  /** World-space position for the entity. */
  readonly position: Position;

  /** Euler rotation in radians (x, y, z). */
  readonly rotation: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  };

  /** Uniform or per-axis scale factor. */
  readonly scale: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  };

  /** Whether this entity should be rendered this frame. */
  readonly visible: boolean;
}

/**
 * Maps simulation entity IDs to their render entity representations.
 *
 * The renderer maintains this map and updates it each frame from the
 * WorldSnapshot. Entities present in the sim but absent from the map
 * should be culled; entities in the map but absent from the sim should
 * be removed.
 */
export type RenderEntityMap = ReadonlyMap<string, RenderEntity>;

/** Callback invoked when a new snapshot is available. */
export type SnapshotCallback = (snapshot: WorldSnapshot) => void;

/** Removes a previously registered callback. */
export type Unsubscribe = () => void;

/**
 * The renderer contract — defines how the Three.js renderer reads
 * simulation state and maps it to render entities.
 *
 * The renderer is a consumer of simulation truth, not the source of
 * truth. It receives WorldSnapshots and produces RenderEntities.
 *
 * ## Update frequency contract
 *
 * The simulation advances at a fixed tick rate (e.g. 20 Hz). The
 * renderer runs at the display refresh rate (e.g. 60 Hz). The renderer
 * may receive the same snapshot across multiple frames; it should
 * interpolate or hold the last known state between ticks. A new
 * snapshot is delivered only when the simulation advances a tick.
 *
 * ## Consistency guarantees
 *
 * - A WorldSnapshot is immutable once delivered.
 * - All entities in a snapshot are consistent with each other (they
 *   represent the same tick).
 * - The renderer must not mutate the snapshot or its contents.
 * - The renderer must not call simulation methods that mutate state.
 */
export interface RendererContract {
  /**
   * Retrieve the current world snapshot.
   *
   * Returns the snapshot for the most recent simulation tick. If the
   * simulation has not yet started, returns the initial state (tick 0,
   * empty entity lists).
   */
  getSnapshot(): WorldSnapshot;

  /**
   * Register a callback invoked whenever a new snapshot is available.
   *
   * The callback fires once per simulation tick, not once per render
   * frame. Multiple callbacks may be registered; they are invoked in
   * registration order.
   */
  onSnapshotUpdate(callback: SnapshotCallback): Unsubscribe;

  /**
   * Map a simulation entity to its render entity representation.
   *
   * This is a pure function: given a sim entity and the current
   * snapshot context, it produces the transform and visibility data
   * the renderer needs. Implementations may cache results keyed by
   * entity id.
   */
  mapEntityToRender(
    entity: Citizen | Building,
    snapshot: WorldSnapshot
  ): RenderEntity;
}
