import type { LiveWorld } from "../../sim/live-world.js";

/** One selectable view, keyed by its `?view=` parameter value. */
export type ViewId =
  | "live"
  | "observatory"
  | "economic"
  | "scenarios"
  | "buildings-districts"
  | "municipal-services"
  | "transportation"
  | "city-chronicle"
  | "simulation-laboratory";

/** Every known view id, in switcher display order. */
export const VIEW_ORDER: readonly ViewId[] = [
  "live",
  "observatory",
  "economic",
  "scenarios",
  "buildings-districts",
  "municipal-services",
  "transportation",
  "city-chronicle",
  "simulation-laboratory",
];

/** The view mounted when the URL names nothing or something unknown. */
export const DEFAULT_VIEW_ID: ViewId = "live";

/** True when `id` is a known view key. */
export function isViewId(id: string): id is ViewId {
  return VIEW_ORDER.some((known) => known === id);
}

/** The one shared world and its origin, handed to every view factory. */
export interface WorldOrigin {
  /** The single assembled live world every view consumes and observes. */
  readonly world: LiveWorld;
  /** Seed the world was generated from; part of every shareable link. */
  readonly seed: number;
  /** Resident count of the world; part of every shareable link. */
  readonly population: number;
}

/** What a view factory receives when it is told to build its view. */
export interface ViewFactoryContext extends WorldOrigin {
  /**
   * True for the page's first mount (a direct ?view= load) and false for an
   * in-app switch over a world another view has already been driving. Views
   * use it to tell "be the entry point" from "inherit the shared state".
   */
  readonly firstMount: boolean;
}

/** A mounted view: start() runs it; destroy() takes it fully back down. */
export interface MountedView {
  start(): void;
  destroy(): void;
}

/** Builds one view over the shared world; the factory owns teardown. */
export type ViewFactory = (context: ViewFactoryContext) => MountedView;
