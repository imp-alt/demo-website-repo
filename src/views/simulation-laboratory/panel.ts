import type { Position } from "../../core/types/index.js";
import type { TickId } from "../../sim/clock/index.js";
import type { LiveWorld } from "../../sim/live-world.js";
import type { PanelRow } from "../../ui/inspection/index.js";
import {
  SPEED_PRESETS,
  SimulationControls,
  formatHour,
  type DayNightController,
} from "../../ui/controls/index.js";
import {
  DEBUG_OVERLAY_IDS,
  ExperimentSession,
  MAX_PERF_SAMPLES,
  PerfSampler,
  readDebugOverlays,
  validateExperimentConfig,
  type DebugOverlayId,
  type DebugOverlayLayer,
  type DebugOverlaySnapshot,
  type ExperimentConfig,
  type ExperimentSample,
  type ExperimentStatus,
  type PerfStats,
} from "./model.js";

// --- Headless laboratory driver -------------------------------------------------
// One driver owns the lab's scenario time, experiment session, and perf
// sampling over the shared world. It is headless — no DOM, no three.js — so
// tests can drive the full lifecycle without a browser. The shared clock is
// stepped by exactly one registered handler; only one view may be mounted at
// a time, since every driver on the same clock would multiply the steps.

/**
 * Real seconds per simulated day for the lab's hour tracker, matching the
 * day/night system's default so scenario time flows at the same pace the
 * Live City view shows.
 */
const LAB_SECONDS_PER_DAY = 120;

/** Hour of day the lab's scenario clock starts at: the morning commute. */
const LAB_START_HOUR = 8;

/** Scenario controls' hour-of-day state: advance, jump, and current hour. */
class LabHourTracker implements DayNightController {
  private hourOfDay: number;

  constructor(startHour: number) {
    this.hourOfDay = ((startHour % 24) + 24) % 24;
  }

  get hour(): number {
    return this.hourOfDay;
  }

  advance(dtSeconds: number): void {
    this.hourOfDay =
      (this.hourOfDay + (dtSeconds * 24) / LAB_SECONDS_PER_DAY) % 24;
    if (this.hourOfDay < 0) {
      this.hourOfDay += 24;
    }
  }

  setHour(hour: number): void {
    this.hourOfDay = ((hour % 24) + 24) % 24;
  }
}

/** Camera position stand-in for tick stepping: the city's building centroid. */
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

/** Weakest utility availability across the grid; 1 when nothing is registered. */
function weakestAvailability(world: LiveWorld): number {
  let weakest = 1;
  for (const utilityId of ["electricity", "water"] as const) {
    const supply = world.utilityNetwork.supplyOf(utilityId);
    if (supply !== null) {
      weakest = Math.min(weakest, supply.availability);
    }
  }
  return weakest;
}

/** Scenario control state at the snapshot moment. */
export interface ScenarioReadout {
  readonly paused: boolean;
  readonly speed: number;
  readonly hour: number;
  readonly tickRateHz: number;
  readonly currentTick: number;
}

/** Experiment session state at the snapshot moment. */
export interface ExperimentReadout {
  readonly status: ExperimentStatus;
  readonly config: ExperimentConfig | null;
  readonly samples: readonly ExperimentSample[];
  readonly progress: number;
}

/** Everything one render of the lab reads from its driver and overlays. */
export interface SimulationLaboratorySnapshot {
  readonly scenario: ScenarioReadout;
  readonly experiment: ExperimentReadout;
  readonly perf: PerfStats;
  readonly overlays: DebugOverlaySnapshot;
  /** Layers the user has switched on; the model renders rows only for these. */
  readonly visibleOverlays: readonly DebugOverlayId[];
}

/**
 * Drives the shared world's clock for the lab: scenario time through the
 * M5.3 controls, one experiment at a time through an {@link ExperimentSession},
 * per-tick wall cost through a {@link PerfSampler}, and debug-overlay reads
 * on demand. Never constructs a world and never adds simulation mechanics —
 * the tick handler steps the shared world exactly once per tick.
 */
export class SimulationLaboratoryDriver {
  private readonly hours: LabHourTracker;
  private readonly controls: SimulationControls;
  private readonly session: ExperimentSession;
  private readonly sampler: PerfSampler;
  private readonly cameraPosition: Position;
  private readonly unsubscribeTick: () => void;

  constructor(private readonly world: LiveWorld) {
    this.hours = new LabHourTracker(LAB_START_HOUR);
    this.controls = new SimulationControls(world.clock, this.hours);
    this.session = new ExperimentSession();
    this.sampler = new PerfSampler();
    this.cameraPosition = cityCentre(world.scaleWorld.city.buildings);
    this.unsubscribeTick = world.clock.onTick((tick) => this.onTick(tick));
  }

  get paused(): boolean {
    return this.controls.isPaused;
  }

  get speed(): number {
    return this.controls.currentSpeed;
  }

  get hour(): number {
    return this.hours.hour;
  }

  get experiment(): ExperimentSession {
    return this.session;
  }

  pause(): void {
    this.controls.pause();
  }

  resume(): void {
    this.controls.resume();
  }

  togglePause(): void {
    this.controls.togglePause();
  }

  /** Fire exactly one tick plus one tick interval of scenario time. */
  step(): void {
    this.controls.step();
  }

  setSpeed(multiplier: number): void {
    this.controls.setSpeed(multiplier);
  }

  /** Jump the scenario clock to an absolute hour of day. */
  jumpToHour(hour: number): void {
    this.controls.setTimeOfDay(hour);
  }

  /**
   * Begin an experiment: the config is validated first, then the previous
   * run's samples are discarded and the scenario clock pinned to the
   * experiment's start hour. Refuses degenerate configs with their reason.
   */
  startExperiment(config: ExperimentConfig): void {
    validateExperimentConfig(config);
    this.session.start(config);
    this.jumpToHour(config.startHour);
  }

  /** End the running experiment early; other states are unaffected. */
  stopExperiment(): void {
    this.session.stop();
  }

  /** Feed one frame of real elapsed seconds into scenario time. */
  advanceFrame(elapsedSeconds: number): void {
    this.controls.advance(elapsedSeconds);
    // Keep the shared interpolation input honest about what actually ran.
    this.world.recordFrameTime(this.controls.scaledElapsed);
  }

  /** Current readings for rendering or assertions; never throws on empty state. */
  snapshot(
    visibleOverlays: readonly DebugOverlayId[] = [...DEBUG_OVERLAY_IDS]
  ): SimulationLaboratorySnapshot {
    return {
      scenario: {
        paused: this.controls.isPaused,
        speed: this.controls.currentSpeed,
        hour: this.hours.hour,
        tickRateHz: this.world.clock.tickRate,
        currentTick: this.world.clock.currentTick,
      },
      experiment: {
        status: this.session.status,
        config: this.session.config,
        samples: this.session.samples,
        progress: this.session.progress,
      },
      perf: this.sampler.stats(),
      overlays: readDebugOverlays(this.world),
      visibleOverlays,
    };
  }

  /** Detach from the shared clock; the driver stops stepping the world. */
  destroy(): void {
    this.unsubscribeTick();
  }

  private onTick(tick: TickId): void {
    const startMs = performance.now();
    this.world.stepTick(tick, this.hours.hour, this.cameraPosition);
    const endMs = performance.now();
    const costMs = endMs - startMs;
    this.sampler.record(costMs, endMs);
    this.session.record({
      tickId: tick,
      hourOfDay: this.hours.hour,
      costMs,
      congestion: this.world.trafficSystem.getCityTraffic().averageCongestion,
      cleanliness: this.world.cleanlinessSystem.cityCleanliness(),
      utilityAvailability: weakestAvailability(this.world),
    });
  }
}

// --- Pure panel model ------------------------------------------------------------

/** Everything the Simulation Laboratory view renders: header plus five groups. */
export interface SimulationLaboratoryPanelModel {
  /** Fixed view title. */
  readonly title: string;
  /** Clock rate, hour, speed, and run-state summary line. */
  readonly subtitle: string;
  /** Live scenario-control readings. */
  readonly scenario: readonly PanelRow[];
  /** Active experiment's config, status, and progress. */
  readonly experiment: readonly PanelRow[];
  /** Sampled metric summaries from the completed or partial run. */
  readonly results: readonly PanelRow[];
  /** Toggleable diagnostic layers currently switched on. */
  readonly overlays: readonly DebugOverlayLayer[];
  /** Tick-cost measurements with the configured rate they compare against. */
  readonly perf: readonly PanelRow[];
}

const VIEW_TITLE = "Simulation Laboratory";

function formatPercent(fraction: number): string {
  return `${String(Math.round(Math.max(0, Math.min(1, fraction)) * 100))}%`;
}

function summarize(
  samples: readonly ExperimentSample[],
  pick: (s: ExperimentSample) => number
): { min: number; avg: number; max: number } {
  if (samples.length === 0) {
    return { min: 0, avg: 0, max: 0 };
  }
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;
  for (const sample of samples) {
    const value = pick(sample);
    min = Math.min(min, value);
    max = Math.max(max, value);
    sum += value;
  }
  return { min, avg: sum / samples.length, max };
}

/**
 * Pure state→model conversion behind the view: the same snapshot always
 * yields the same sections and rows, so content stays testable without a
 * DOM. Every figure comes from the driver's reads of the shared simulation;
 * an idle lab, an empty result set, and unregistered systems are valid
 * readings, not errors.
 */
export function buildSimulationLaboratoryPanel(
  snapshot: SimulationLaboratorySnapshot
): SimulationLaboratoryPanelModel {
  const { scenario, experiment, perf } = snapshot;

  // --- Scenario -------------------------------------------------------------------
  const scenarioRows: PanelRow[] = [
    {
      label: "Clock",
      value: `${String(scenario.tickRateHz)} Hz · ${formatHour(scenario.hour)} · tick ${String(scenario.currentTick)}`,
    },
    {
      label: "Run state",
      value: scenario.paused
        ? "paused"
        : `running at ×${String(scenario.speed)}`,
    },
  ];

  // --- Experiment -------------------------------------------------------------------
  const experimentRows: PanelRow[] = [];
  if (experiment.config === null) {
    experimentRows.push({
      label: "Experiment",
      value: "none configured — set a name, hour, and tick budget to begin",
    });
  } else {
    experimentRows.push(
      {
        label: "Experiment",
        value: `"${experiment.config.name}"`,
      },
      {
        label: "Scenario",
        value: `pinned to hour ${formatHour(experiment.config.startHour)} · budget ${String(experiment.config.tickBudget)} ticks`,
      },
      {
        label: "Status",
        value:
          experiment.status === "running"
            ? `running — ${formatPercent(experiment.progress)} of the budget sampled`
            : experiment.status === "completed"
              ? `completed — ${String(experiment.samples.length)} samples recorded`
              : `stopped after ${String(experiment.samples.length)} sample${experiment.samples.length === 1 ? "" : "s"}`,
      }
    );
  }

  // --- Results -------------------------------------------------------------------------
  const results: PanelRow[] = [];
  if (experiment.samples.length === 0) {
    results.push({
      label: "Samples",
      value: "no tick samples yet",
    });
  } else {
    const congestion = summarize(experiment.samples, (s) => s.congestion);
    const cleanliness = summarize(experiment.samples, (s) => s.cleanliness);
    const availability = summarize(
      experiment.samples,
      (s) => s.utilityAvailability
    );
    results.push(
      {
        label: "Congestion (mean traffic)",
        value: `min ${formatPercent(congestion.min)} · avg ${formatPercent(congestion.avg)} · max ${formatPercent(congestion.max)}`,
      },
      {
        label: "Cleanliness",
        value: `min ${String(Math.round(cleanliness.min))}/100 · avg ${String(Math.round(cleanliness.avg))}/100 · max ${String(Math.round(cleanliness.max))}/100`,
      },
      {
        label: "Utility availability",
        value: `min ${formatPercent(availability.min)} · avg ${formatPercent(availability.avg)} · max ${formatPercent(availability.max)}`,
      },
      {
        label: "Latest sample",
        value: `tick ${String(experiment.samples[experiment.samples.length - 1]?.tickId ?? 0)} at hour ${formatHour(experiment.samples[experiment.samples.length - 1]?.hourOfDay ?? scenario.hour)}`,
      }
    );
  }

  // --- Overlays ------------------------------------------------------------------------------
  const visible = new Set(snapshot.visibleOverlays);
  const overlays = snapshot.overlays.layers.filter((layer) =>
    visible.has(layer.id)
  );

  // --- Performance ----------------------------------------------------------------------------
  const perfRows: PanelRow[] = [
    {
      label: "Measured ticks",
      value: `${String(perf.totalTicks)} total · ${String(perf.sampleCount)} in the rolling window (max ${String(MAX_PERF_SAMPLES)})`,
    },
    {
      label: "Tick cost (avg / max / p95)",
      value:
        perf.sampleCount === 0
          ? "not measured yet"
          : `${perf.avgMs.toFixed(3)} ms · ${perf.maxMs.toFixed(3)} ms · ${perf.p95Ms.toFixed(3)} ms`,
    },
    {
      label: "Achieved rate",
      value:
        perf.achievedTicksPerSecond === null
          ? "needs two samples within the window"
          : `${perf.achievedTicksPerSecond.toFixed(1)} ticks/s observed vs ${String(scenario.tickRateHz)} Hz configured`,
    },
    {
      label: "Note",
      value:
        "wall-clock cost of stepping the shared world on this host, including everything that shares the frame — not isolated sim cost",
    },
  ];

  return {
    title: VIEW_TITLE,
    subtitle:
      `${String(scenario.tickRateHz)} Hz clock · ${formatHour(scenario.hour)} · ` +
      (scenario.paused ? "paused" : `speed ×${String(scenario.speed)}`) +
      (experiment.config === null
        ? ""
        : ` · experiment "${experiment.config.name}" ${experiment.status}`),
    scenario: scenarioRows,
    experiment: experimentRows,
    results,
    overlays,
    perf: perfRows,
  };
}

// --- DOM view ------------------------------------------------------------------------------

/** Options for the Simulation Laboratory view. */
export interface SimulationLaboratoryViewOptions {
  /** The shared assembled world this view drives and observes. */
  readonly world: LiveWorld;
  /** Element the view attaches to; defaults to `document.body`. */
  readonly parent?: HTMLElement;
}

/** A mounted Simulation Laboratory view over the shared world. */
export interface SimulationLaboratoryView {
  /** The view's root element, attached to the parent at construction. */
  readonly root: HTMLElement;
  /** Renders the current state and starts the frame loop. */
  start(): void;
  /** Re-reads the driver and re-renders immediately. */
  refresh(): void;
  /** Stops the frame loop, detaches from the clock, and removes the view. */
  destroy(): void;
}

const PANEL_STYLE = [
  "box-sizing:border-box",
  "max-width:min(34rem, calc(100vw - 16px))",
  "margin:8px auto",
  "padding:12px 14px",
  "border-radius:8px",
  "background:rgba(18,20,24,0.9)",
  "color:#ffffff",
  "font:12px/1.5 system-ui, sans-serif",
  "overflow-wrap:anywhere",
].join(";");

const SECTION_HEADING_STYLE =
  "margin:12px 0 2px;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;opacity:0.8";

const ROW_LIST_STYLE =
  "margin:0;display:grid;grid-template-columns:auto 1fr;gap:0 10px";

const BUTTON_STYLE =
  "font:inherit;color:inherit;background:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.25);border-radius:4px;padding:2px 8px;cursor:pointer";

const INPUT_STYLE =
  "font:inherit;color:inherit;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.25);border-radius:4px;padding:2px 6px;width:5rem";

/** Scenario presets mirroring the traffic system's rush-hour windows. */
const SCENARIO_PRESETS: readonly { label: string; hour: number }[] = [
  { label: "Morning rush", hour: 8 },
  { label: "Evening rush", hour: 17 },
  { label: "Off-peak", hour: 2 },
];

function appendHeading(parent: HTMLElement, text: string): void {
  const heading = document.createElement("h3");
  heading.textContent = text;
  heading.style.cssText = SECTION_HEADING_STYLE;
  parent.append(heading);
}

function appendRowList(parent: HTMLElement, rows: readonly PanelRow[]): void {
  const list = document.createElement("dl");
  list.style.cssText = ROW_LIST_STYLE;
  for (const row of rows) {
    const term = document.createElement("dt");
    term.textContent = row.label;
    term.style.cssText = "opacity:0.7;white-space:nowrap";
    const detail = document.createElement("dd");
    detail.textContent = row.value;
    detail.style.margin = "0";
    list.append(term, detail);
  }
  parent.append(list);
}

function appendButton(
  parent: HTMLElement,
  label: string,
  onClick: () => void
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.style.cssText = BUTTON_STYLE;
  button.addEventListener("click", onClick);
  parent.append(button);
  return button;
}

/** Frames longer than this are clamped so a background tab cannot flood ticks. */
const MAX_FRAME_SECONDS = 0.25;

/** Minimum milliseconds between throttle-rendered updates inside the loop. */
const RENDER_INTERVAL_MS = 200;

/**
 * Creates the Simulation Laboratory view: a standalone instrument panel over
 * the shared live world for running configurable experiments, controlling
 * scenario time with the M5.3 controls, toggling per-system diagnostic
 * overlays, and watching bounded per-tick wall-cost measurements. It drives
 * the shared world's clock through one registered tick handler and never
 * builds a second simulation. Navigation mounts one view at a time and
 * destroy() detaches the driver, so the mounted laboratory is always the
 * only tick subscriber stepping the world.
 */
export function createSimulationLaboratoryView(
  options: SimulationLaboratoryViewOptions
): SimulationLaboratoryView {
  const driver = new SimulationLaboratoryDriver(options.world);
  const visibleOverlays = new Set<DebugOverlayId>(DEBUG_OVERLAY_IDS);

  const root = document.createElement("aside");
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", VIEW_TITLE);
  root.style.cssText = PANEL_STYLE;
  (options.parent ?? document.body).append(root);

  const titleEl = document.createElement("h2");
  titleEl.style.cssText = "margin:0;font-size:15px;line-height:1.3";
  const subtitleEl = document.createElement("p");
  subtitleEl.style.cssText = "margin:2px 0 0;font-size:11px;opacity:0.75";
  const bodyEl = document.createElement("div");
  root.append(titleEl, subtitleEl, bodyEl);

  // --- Persistent controls (static DOM; labels updated on render) -------------------
  const controlsBar = document.createElement("div");
  controlsBar.style.cssText =
    "display:flex;flex-wrap:wrap;gap:6px;margin-top:8px";
  root.append(controlsBar);

  const pauseButton = appendButton(controlsBar, "Pause", () => {
    driver.togglePause();
    render();
  });
  appendButton(controlsBar, "Step", () => {
    driver.step();
    render();
  });
  for (const preset of SPEED_PRESETS) {
    appendButton(controlsBar, `×${String(preset)}`, () => {
      driver.setSpeed(preset);
      render();
    });
  }

  const timeRow = document.createElement("div");
  timeRow.style.cssText =
    "display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:6px";
  const hourLabel = document.createElement("label");
  hourLabel.textContent = "Hour:";
  const hourInput = document.createElement("input");
  hourInput.type = "number";
  hourInput.min = "0";
  hourInput.max = "23";
  hourInput.step = "1";
  hourInput.style.cssText = INPUT_STYLE;
  hourInput.addEventListener("change", () => {
    const value = Number(hourInput.value);
    if (Number.isFinite(value)) {
      driver.jumpToHour(value);
      render();
    }
  });
  hourLabel.append(hourInput);
  timeRow.append(hourLabel);
  for (const preset of SCENARIO_PRESETS) {
    appendButton(timeRow, preset.label, () => {
      driver.jumpToHour(preset.hour);
      render();
    });
  }
  root.append(timeRow);

  // --- Experiment form ---------------------------------------------------------------------
  const experimentForm = document.createElement("div");
  experimentForm.style.cssText =
    "display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:6px";
  const nameLabel = document.createElement("label");
  nameLabel.textContent = "Name:";
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.value = "Rush-hour stress";
  nameInput.style.cssText = `${INPUT_STYLE};width:10rem`;
  nameLabel.append(nameInput);
  const startHourLabel = document.createElement("label");
  startHourLabel.textContent = "Start hour:";
  const startHourInput = document.createElement("input");
  startHourInput.type = "number";
  startHourInput.min = "0";
  startHourInput.max = "23";
  startHourInput.step = "1";
  startHourInput.value = "8";
  startHourInput.style.cssText = INPUT_STYLE;
  startHourLabel.append(startHourInput);
  const budgetLabel = document.createElement("label");
  budgetLabel.textContent = "Tick budget:";
  const budgetInput = document.createElement("input");
  budgetInput.type = "number";
  budgetInput.min = "1";
  budgetInput.step = "1";
  budgetInput.value = "200";
  budgetInput.style.cssText = INPUT_STYLE;
  budgetLabel.append(budgetInput);
  const errorEl = document.createElement("p");
  errorEl.style.cssText = "margin:4px 0 0;font-size:11px;color:#ff9d9d";
  appendButton(experimentForm, "Start experiment", () => {
    try {
      driver.startExperiment({
        name: nameInput.value,
        startHour: Number(startHourInput.value),
        tickBudget: Number(budgetInput.value),
      });
      errorEl.textContent = "";
    } catch (error) {
      errorEl.textContent =
        error instanceof Error ? error.message : String(error);
    }
    render();
  });
  appendButton(experimentForm, "Stop", () => {
    driver.stopExperiment();
    render();
  });
  experimentForm.append(nameLabel, startHourLabel, budgetLabel);
  root.append(experimentForm, errorEl);

  // --- Overlay toggles ------------------------------------------------------------------------
  const overlayToggles = document.createElement("div");
  overlayToggles.style.cssText =
    "display:flex;flex-wrap:wrap;gap:10px;margin-top:6px";
  for (const id of DEBUG_OVERLAY_IDS) {
    const label = document.createElement("label");
    label.style.cssText = "display:flex;gap:4px;align-items:center";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = true;
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        visibleOverlays.add(id);
      } else {
        visibleOverlays.delete(id);
      }
      render();
    });
    label.append(checkbox, document.createTextNode(id));
    overlayToggles.append(label);
  }
  root.append(overlayToggles);

  // --- Frame loop ----------------------------------------------------------------------------------
  let frameHandle: number | null = null;
  let lastFrameMs = 0;
  let lastRenderMs = 0;

  function render(): void {
    const model = buildSimulationLaboratoryPanel(
      driver.snapshot([...visibleOverlays])
    );
    titleEl.textContent = model.title;
    subtitleEl.textContent = model.subtitle;
    pauseButton.textContent = driver.paused ? "Resume" : "Pause";
    bodyEl.replaceChildren();

    appendHeading(bodyEl, "Scenario");
    appendRowList(bodyEl, model.scenario);

    appendHeading(bodyEl, "Experiment");
    appendRowList(bodyEl, model.experiment);

    appendHeading(bodyEl, "Results");
    appendRowList(bodyEl, model.results);

    appendHeading(bodyEl, "Diagnostic overlays");
    if (model.overlays.length === 0) {
      appendRowList(bodyEl, [
        { label: "Overlays", value: "all hidden — switch a layer on above" },
      ]);
    }
    for (const layer of model.overlays) {
      appendHeading(
        bodyEl,
        `${layer.label} — ${String(Math.round(layer.severity * 100))}% stress`
      );
      appendRowList(bodyEl, layer.rows);
    }

    appendHeading(bodyEl, "Performance");
    appendRowList(bodyEl, model.perf);
    lastRenderMs = performance.now();
  }

  function animate(currentMs: number): void {
    frameHandle = requestAnimationFrame(animate);
    const elapsed = Math.min(
      (currentMs - lastFrameMs) / 1000,
      MAX_FRAME_SECONDS
    );
    lastFrameMs = currentMs;
    driver.advanceFrame(elapsed);
    if (currentMs - lastRenderMs >= RENDER_INTERVAL_MS) {
      render();
    }
  }

  return {
    root,
    start() {
      render();
      lastFrameMs = performance.now();
      frameHandle = requestAnimationFrame(animate);
    },
    refresh() {
      render();
    },
    destroy() {
      if (frameHandle !== null) {
        cancelAnimationFrame(frameHandle);
        frameHandle = null;
      }
      driver.destroy();
      root.remove();
    },
  };
}
