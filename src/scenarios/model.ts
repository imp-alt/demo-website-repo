import { formatHour } from "../ui/controls/index.js";
import type { ScenarioRunnerSnapshot } from "./runner.js";
import type { Scenario } from "./types.js";

/** One scenario's card state in the panel: what it is and whether it runs. */
export interface ScenarioCardModel {
  readonly id: string;
  readonly title: string;
  readonly capability: string;
  /** True while this scenario's run is the active one. */
  readonly running: boolean;
}

/** One timeline row as rendered: an hour label plus the narrated line. */
export interface TimelineRowModel {
  readonly hourLabel: string;
  readonly text: string;
}

/** Everything the demonstration view renders, derived purely from state. */
export interface ScenarioPanelModel {
  /** Fixed view title. */
  readonly title: string;
  /** One-line summary of where the active run stands. */
  readonly statusLine: string;
  /** The scenario catalog in registry order. */
  readonly cards: readonly ScenarioCardModel[];
  /** The most recent timeline rows, oldest first, within the render bound. */
  readonly timeline: readonly TimelineRowModel[];
}

/** Timeline rows kept in the DOM; the oldest drop off the top past this. */
export const TIMELINE_RENDER_LIMIT = 120;

const VIEW_TITLE = "Demonstration Scenarios";

/**
 * Pure state→model conversion behind the demonstration view: the same
 * catalog and runner snapshot always yield the same cards, status line,
 * and timeline rows, so content stays testable without a DOM.
 */
export function buildScenarioPanel(
  catalog: readonly Scenario[],
  snapshot: ScenarioRunnerSnapshot,
  timelineLimit: number = TIMELINE_RENDER_LIMIT
): ScenarioPanelModel {
  const activeTitle =
    catalog.find((scenario) => scenario.id === snapshot.scenarioId)?.title ??
    null;

  let statusLine: string;
  if (snapshot.status === "running" && activeTitle !== null) {
    statusLine =
      `"${activeTitle}" is running — ${formatHour(snapshot.hour)}, tick ` +
      `${String(snapshot.tick)}. Every line below was observed live.`;
  } else if (snapshot.status === "completed" && activeTitle !== null) {
    statusLine =
      `"${activeTitle}" completed after ${String(snapshot.observations.length)} ` +
      `observations — read what the city showed in the timeline.`;
  } else {
    statusLine =
      "Pick a scenario and press Run — the shared city reacts through its " +
      "genuine simulation, and the timeline records what actually happened.";
  }

  const cards: ScenarioCardModel[] = catalog.map((scenario) => ({
    id: scenario.id,
    title: scenario.title,
    capability: scenario.capability,
    running:
      snapshot.status === "running" && snapshot.scenarioId === scenario.id,
  }));

  const timeline: TimelineRowModel[] = snapshot.observations
    .slice(-Math.max(0, timelineLimit))
    .map((observation) => ({
      hourLabel: formatHour(observation.hour),
      text: observation.text,
    }));

  return { title: VIEW_TITLE, statusLine, cards, timeline };
}
