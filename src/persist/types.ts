import type { Position } from "../core/types/index.js";
import type { Building } from "../core/types/building.js";
import type { Citizen } from "../core/types/citizen.js";
import type { NavGraph } from "../nav/types.js";

/** Camera state for persistence and URL encoding. */
export interface CameraState {
  readonly position: Position;
  readonly target: Position;
}

/** Simulation configuration flags that can be shared via URL. */
export interface SimConfig {
  readonly seed: number;
  readonly speed: number;
  readonly paused: boolean;
}

/** A complete world snapshot for save/load. */
export interface WorldSnapshot {
  readonly version: number;
  readonly seed: number;
  readonly camera: CameraState;
  readonly config: SimConfig;
  readonly buildings: readonly Building[];
  readonly citizens: readonly Citizen[];
  readonly navGraph: NavGraph;
}

/** Persisted state with metadata wrapping the snapshot. */
export interface PersistedState {
  readonly snapshot: WorldSnapshot;
  readonly savedAt: number;
}

/** URL-encoded state for shareable configuration/navigation. */
export interface URLState {
  readonly seed: number | null;
  readonly population: number | null;
  readonly cameraPosition: Position | null;
  readonly cameraTarget: Position | null;
  readonly speed: number | null;
  readonly paused: boolean | null;
}
