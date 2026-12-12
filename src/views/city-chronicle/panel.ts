import type { LiveWorld } from "../../sim/live-world.js";
import type { PanelRow } from "../../ui/inspection/index.js";
import {
  ChronicleSampler,
  readCityChronicle,
  readRecentTradeEntries,
  type ChronicleMetricId,
  type ChronicleSample,
  type ChronicleTradeEntry,
} from "./model.js";

/** One metric's rendered trend: its recorded points plus a text summary. */
export interface ChronicleTrendRow {
  /** Human-readable metric name. */
  readonly label: string;
  /** Recorded values oldest first; drives the inline sparkline. */
  readonly values: readonly number[];
  /** Direction arrow and latest value as readable text. */
  readonly summary: string;
}

/** Everything the City Chronicle view renders: header plus five sections. */
export interface CityChroniclePanelModel {
  /** Fixed view title. */
  readonly title: string;
  /** Sample count and observed tick range line. */
  readonly subtitle: string;
  /** Historical timeline: one row per kept sample, newest first. */
  readonly timeline: readonly PanelRow[];
  /** Time-series trends: one row per tracked metric. */
  readonly trends: readonly ChronicleTrendRow[];
  /** Notable incidents derived between consecutive samples, newest first. */
  readonly incidents: readonly PanelRow[];
  /** Recent inter-settlement trades, newest first. */
  readonly trades: readonly PanelRow[];
  /** Changes over time: deltas between the two latest samples. */
  readonly changes: readonly PanelRow[];
}

const VIEW_TITLE = "City Chronicle";

/** Timeline rows rendered before the list grows past this bound. */
const TIMELINE_ROW_LIMIT = 12;

interface TrendSpec {
  readonly metric: ChronicleMetricId;
  readonly label: string;
}

const TREND_SPECS: readonly TrendSpec[] = [
  { metric: "population", label: "Population" },
  { metric: "cleanliness", label: "Cleanliness" },
  {
    metric: "electricityAvailability",
    label: "Electricity availability",
  },
  { metric: "waterAvailability", label: "Water availability" },
  { metric: "congestion", label: "Road congestion" },
  { metric: "busesWithRiders", label: "Buses carrying riders" },
];

function formatPercent(fraction: number): string {
  return `${String(Math.round(Math.max(0, Math.min(1, fraction)) * 100))}%`;
}

function describeDelta(delta: number, unit: string): string {
  if (delta === 0) {
    return `unchanged (${unit})`;
  }
  const sign = delta > 0 ? "+" : "\u2212";
  return `${sign}${String(Math.abs(Math.round(delta * 10) / 10))} ${unit}`;
}

function summarizeTrend(values: readonly number[]): string {
  if (values.length === 0) {
    return "no readings yet";
  }
  const latest = values.at(-1)!;
  if (values.length === 1) {
    return `latest ${String(Math.round(latest * 100) / 100)} — awaiting more samples`;
  }
  const first = values[0];
  const delta = latest - first;
  const direction =
    Math.abs(delta) < 1e-9
      ? "steady"
      : delta > 0
        ? `\u2191 rising`
        : "\u2193 falling";
  return `${direction} \u00b7 latest ${String(Math.round(latest * 100) / 100)}`;
}

function sampleToTimelineRow(sample: ChronicleSample): PanelRow {
  const outageText =
    sample.activeOutages.length === 0
      ? "no open outages"
      : `outage: ${sample.activeOutages.join(", ")}`;
  return {
    label: `Tick ${String(sample.tick)}`,
    value: `${String(sample.population)} residents · cleanliness ${String(Math.round(sample.cleanliness))}/100 · congestion ${formatPercent(sample.congestion)} · ${outageText}`,
  };
}

/**
 * Pure state→model conversion behind the view: the same recorded history
 * always yields the same timeline, trends, incidents, trade rows, and change
 * rows, so content stays testable without a DOM. The chronicle reads history
 * as a timeline of observed moments and their differences — never as a status
 * board — which keeps it distinct from point-in-time system panels.
 */
export function buildCityChroniclePanel(
  sampler: ChronicleSampler,
  tradeEntries: readonly ChronicleTradeEntry[] = []
): CityChroniclePanelModel {
  const history = sampler.history();
  const latest = sampler.latest();
  const previous = sampler.previous();

  // --- Historical timeline --------------------------------------------------
  const timeline: PanelRow[] = [];
  const shown = history.slice(-TIMELINE_ROW_LIMIT).reverse();
  if (shown.length === 0) {
    timeline.push({
      label: "No entries yet",
      value: "the chronicle starts recording once the view observes the city",
    });
  } else {
    for (const sample of shown) {
      timeline.push(sampleToTimelineRow(sample));
    }
  }

  // --- Time-series trends ------------------------------------------------------
  const trends: ChronicleTrendRow[] = TREND_SPECS.map((spec) => {
    const values = sampler.series(spec.metric).map((point) => point.value);
    return { label: spec.label, values, summary: summarizeTrend(values) };
  });

  // --- Notable incidents --------------------------------------------------------
  const incidentsLog = sampler.incidents();
  const incidents: PanelRow[] =
    incidentsLog.length === 0
      ? [
          {
            label: "No incidents",
            value:
              "nothing notable has changed between consecutive observations",
          },
        ]
      : incidentsLog
          .slice()
          .reverse()
          .map((incident) => ({
            label: `Sample ${String(incident.sample)} · tick ${String(incident.tick)}`,
            value: incident.description,
          }));

  // --- Recent trades ----------------------------------------------------------
  const trades: PanelRow[] =
    tradeEntries.length === 0
      ? [
          {
            label: "No trades yet",
            value:
              "merchant trucks dispatch once a linked settlement pair shows a profitable surplus against need",
          },
        ]
      : tradeEntries.map((entry) => ({
          label: entry.label,
          value: entry.value,
        }));

  // --- Changes over time ----------------------------------------------------------
  const changes: PanelRow[] = [];
  if (latest === null) {
    changes.push({
      label: "No baseline",
      value: "the first observation establishes the city's starting state",
    });
  } else if (previous === null) {
    changes.push({
      label: "Baseline recorded",
      value: `${String(latest.population)} residents · cleanliness ${String(Math.round(latest.cleanliness))}/100 · congestion ${formatPercent(latest.congestion)} — deltas appear from the next sample`,
    });
  } else {
    changes.push({
      label: "Population",
      value: describeDelta(
        latest.population - previous.population,
        "residents"
      ),
    });
    changes.push({
      label: "Cleanliness",
      value: describeDelta(latest.cleanliness - previous.cleanliness, "points"),
    });
    changes.push({
      label: "Congestion",
      value: describeDelta(
        (latest.congestion - previous.congestion) * 100,
        "percentage points"
      ),
    });
    changes.push({
      label: "Open outages",
      value:
        latest.activeOutages.length === previous.activeOutages.length
          ? latest.activeOutages.length === 0
            ? "none, unchanged"
            : `${String(latest.activeOutages.length)}, unchanged (${latest.activeOutages.join(", ")})`
          : latest.activeOutages.length > previous.activeOutages.length
            ? `rising — now ${latest.activeOutages.join(", ") || "open"}`
            : `clearing — now ${latest.activeOutages.join(", ") || "none open"}`,
    });
  }

  const tickRange =
    history.length === 0
      ? "no samples recorded"
      : `ticks ${String(history[0].tick)}\u2013${String(latest!.tick)}`;

  return {
    title: VIEW_TITLE,
    subtitle: `${String(sampler.observedCount())} observation${sampler.observedCount() === 1 ? "" : "s"} · ${tickRange}`,
    timeline,
    trends,
    incidents,
    trades,
    changes,
  };
}

/** Options for the City Chronicle view. */
export interface CityChronicleViewOptions {
  /** The shared assembled world this view observes. */
  readonly world: LiveWorld;
  /** Element the view attaches to; defaults to `document.body`. */
  readonly parent?: HTMLElement;
}

/** A mounted City Chronicle view over the shared world. */
export interface CityChronicleView {
  /** The view's root element, attached to the parent at construction. */
  readonly root: HTMLElement;
  /** Renders the current state; safe to call repeatedly. */
  start(): void;
  /** Re-reads the shared world and appends one new chronicle sample. */
  refresh(): void;
  /** Detaches the view from the document. */
  destroy(): void;
}

const PANEL_STYLE = [
  "box-sizing:border-box",
  "max-width:min(30rem, calc(100vw - 16px))",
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

const SPARKLINE_WIDTH = 120;
const SPARKLINE_HEIGHT = 18;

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

function appendHeading(parent: HTMLElement, text: string): void {
  const heading = document.createElement("h3");
  heading.textContent = text;
  heading.style.cssText = SECTION_HEADING_STYLE;
  parent.append(heading);
}

/**
 * Dependency-free sparkline: an inline SVG polyline scaled to the recorded
 * values, marked aria-hidden because the trend's accessible meaning lives in
 * the adjacent text summary, never in the decorative shape.
 */
function makeSparkline(values: readonly number[]): SVGSVGElement | null {
  if (values.length < 2) {
    return null;
  }
  let min = values[0];
  let max = values[0];
  for (const value of values) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const span = max - min;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute(
    "viewBox",
    `0 0 ${String(SPARKLINE_WIDTH)} ${String(SPARKLINE_HEIGHT)}`
  );
  svg.setAttribute("width", String(SPARKLINE_WIDTH));
  svg.setAttribute("height", String(SPARKLINE_HEIGHT));
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "display:block;margin-top:2px;opacity:0.85";
  const points = values
    .map((value, i) => {
      const x = (i / (values.length - 1)) * SPARKLINE_WIDTH;
      const y =
        span === 0
          ? SPARKLINE_HEIGHT / 2
          : SPARKLINE_HEIGHT - ((value - min) / span) * SPARKLINE_HEIGHT;
      return `${String(x.toFixed(1))},${String(y.toFixed(1))}`;
    })
    .join(" ");
  const polyline = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "polyline"
  );
  polyline.setAttribute("points", points);
  polyline.setAttribute("fill", "none");
  polyline.setAttribute("stroke", "currentColor");
  polyline.setAttribute("stroke-width", "1.5");
  svg.append(polyline);
  return svg;
}

function appendTrendList(
  parent: HTMLElement,
  rows: readonly ChronicleTrendRow[]
): void {
  const list = document.createElement("div");
  list.style.cssText = "display:flex;flex-direction:column;gap:6px";
  for (const row of rows) {
    const entry = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = `${row.label}: ${row.summary}`;
    entry.append(label);
    const sparkline = makeSparkline(row.values);
    if (sparkline !== null) {
      entry.append(sparkline);
    }
    list.append(entry);
  }
  parent.append(list);
}

/**
 * Creates the City Chronicle view: a standalone read-only observer over the
 * shared live world showing the city's historical timeline, per-metric
 * time-series trends, notable incidents between observations, and changes
 * over time. It consumes the shared simulation and never steps it or runs a
 * competing one; each {@link CityChronicleView.refresh} appends exactly one
 * observed sample to the bounded record.
 */
export function createCityChronicleView(
  options: CityChronicleViewOptions
): CityChronicleView {
  const sampler = new ChronicleSampler();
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

  function render(): void {
    sampler.observe(readCityChronicle(options.world));
    const model = buildCityChroniclePanel(
      sampler,
      readRecentTradeEntries(options.world)
    );

    titleEl.textContent = model.title;
    subtitleEl.textContent = model.subtitle;
    bodyEl.replaceChildren();

    appendHeading(bodyEl, "Historical timeline");
    appendRowList(bodyEl, model.timeline);

    appendHeading(bodyEl, "Time-series trends");
    appendTrendList(bodyEl, model.trends);

    appendHeading(bodyEl, "Notable incidents");
    appendRowList(bodyEl, model.incidents);

    appendHeading(bodyEl, "Recent trades");
    appendRowList(bodyEl, model.trades);

    appendHeading(bodyEl, "Changes over time");
    appendRowList(bodyEl, model.changes);
  }

  return {
    root,
    start() {
      render();
    },
    refresh() {
      render();
    },
    destroy() {
      root.remove();
    },
  };
}
