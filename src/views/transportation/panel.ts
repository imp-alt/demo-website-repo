import type { LiveWorld } from "../../sim/live-world.js";
import type { PanelRow } from "../../ui/inspection/index.js";
import { readTransportation, type TransportationSnapshot } from "./model.js";

/** Everything the Transportation Center renders: header plus four groups. */
export interface TransportationPanelModel {
  /** Fixed view title. */
  readonly title: string;
  /** Hour, segment count, vehicle and bus-count summary line. */
  readonly subtitle: string;
  /** Navigation-graph shape rows: node kinds, edge kinds, segments. */
  readonly navGraph: readonly PanelRow[];
  /** Citywide traffic summary plus the worst segments by congestion. */
  readonly traffic: readonly PanelRow[];
  /** One row per registered shuttle: purpose, state, route to target. */
  readonly vehicleRoutes: readonly PanelRow[];
  /** Stops, routes, buses with riders, and in-progress citizen trips. */
  readonly transit: readonly PanelRow[];
  /** True when the city has no transit stops or routes to observe. */
  readonly transitEmpty: boolean;
}

const VIEW_TITLE = "Transportation Center";

/** Worst-congestion rows surfaced under the citywide summary. */
const WORST_SEGMENT_COUNT = 3;

function formatHour(hour: number): string {
  const totalMinutes = Math.floor((((hour % 24) + 24) % 24) * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatPercent(fraction: number): string {
  return `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
}

function formatPosition(position: { x: number; y: number; z: number }): string {
  return `(${position.x.toFixed(1)}, ${position.y.toFixed(1)}, ${position.z.toFixed(1)})`;
}

function formatCongestion(state: {
  congestion: number;
  speedFactor: number;
  vehicleLoad: number;
}): string {
  return `${formatPercent(state.congestion)} congested · speed ×${state.speedFactor.toFixed(2)} · ${String(state.vehicleLoad)} vehicles aboard load`;
}

function joinKinds(counts: Readonly<Record<string, number>>): string {
  return Object.entries(counts)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${count} ${kind}`)
    .join(" · ");
}

/**
 * Pure state→model conversion behind the view: the same snapshot always
 * yields the same sections and rows, so content stays testable without a
 * DOM. Congestion figures come straight from the shared traffic system;
 * zero load before any vehicle step is a valid reading, not an error.
 */
export function buildTransportationPanel(
  snapshot: TransportationSnapshot
): TransportationPanelModel {
  const navGraph: PanelRow[] = [
    { label: "Nodes", value: `${String(snapshot.navGraph.nodeCount)} total` },
    {
      label: "Node kinds",
      value: joinKinds(snapshot.navGraph.nodesByKind),
    },
    { label: "Edges", value: `${String(snapshot.navGraph.edgeCount)} total` },
    {
      label: "Edge kinds",
      value: joinKinds(snapshot.navGraph.edgesByKind),
    },
    {
      label: "Road segments",
      value: `${String(snapshot.navGraph.roadSegmentCount)} drivable segments`,
    },
  ];

  const city = snapshot.cityTraffic;
  const traffic: PanelRow[] = [
    {
      label: "Citywide",
      value: `${formatPercent(city.averageCongestion)} average · peak ${formatPercent(city.maxCongestion)} · ${String(city.occupiedSegmentCount)} of ${String(city.segmentCount)} segments carry vehicles`,
    },
    {
      label: "Rush hour",
      value: city.isRushHour
        ? "active — commuter demand added"
        : "off-peak — only real vehicles counted",
    },
    {
      label: "Busiest segment",
      value: city.busiestSegmentId ?? "none recorded",
    },
  ];

  const worst = [...snapshot.roadSegments]
    .sort(
      (a, b) =>
        b.congestion - a.congestion || a.segmentId.localeCompare(b.segmentId)
    )
    .slice(0, WORST_SEGMENT_COUNT);
  for (const segment of worst) {
    traffic.push({
      label: `Worst · ${segment.segmentId}`,
      value: formatCongestion(segment),
    });
  }

  const vehicleRoutes: PanelRow[] = snapshot.vehicles.map((vehicle) => ({
    label: `${vehicle.purpose} · ${vehicle.id}`,
    value: `${vehicle.state} at ${formatPosition(vehicle.position)} → ${formatPosition(vehicle.destination)}`,
  }));

  const transitRows: PanelRow[] = [];
  const transitEmpty =
    snapshot.transitStops.length === 0 && snapshot.transitRoutes.length === 0;
  if (transitEmpty) {
    transitRows.push({
      label: "Public transportation",
      value:
        "No route defined — this city grew without two transport facilities to host one.",
    });
  } else {
    for (const stop of snapshot.transitStops) {
      transitRows.push({
        label: `Stop · ${stop.id}`,
        value: formatPosition(stop.position),
      });
    }
    for (const route of snapshot.transitRoutes) {
      transitRows.push({
        label: `Route · ${route.routeId}`,
        value: route.stopIds.join(" → "),
      });
    }
    for (const bus of snapshot.transitBuses) {
      transitRows.push({
        label: `Bus · ${bus.id}`,
        value: `heading to ${bus.targetStopId} · ${String(bus.passengerIds.length)} of ${String(bus.capacity)} seats filled · ${bus.state}`,
      });
    }
    for (const ride of snapshot.transitRides) {
      transitRows.push({
        label: `Trip · ${ride.citizenId}`,
        value: `${ride.phase}: ${ride.originStopId} → ${ride.destinationStopId} on route ${ride.routeId}`,
      });
    }
  }

  return {
    title: VIEW_TITLE,
    subtitle: `hour ${formatHour(snapshot.hour)} · ${String(snapshot.navGraph.roadSegmentCount)} road segments · ${String(snapshot.vehicles.length)} shuttles · ${String(snapshot.transitBuses.length)} buses`,
    navGraph,
    traffic,
    vehicleRoutes,
    transit: transitRows,
    transitEmpty,
  };
}

/** Options for the Transportation Center view. */
export interface TransportationViewOptions {
  /** The shared assembled world this view observes. */
  readonly world: LiveWorld;
  /** Initial hour-of-day reading before the first refresh; defaults to noon. */
  readonly hourOfDay?: number;
  /** Element the view attaches to; defaults to `document.body`. */
  readonly parent?: HTMLElement;
}

/** A mounted Transportation Center view over the shared world. */
export interface TransportationView {
  /** The view's root element, attached to the parent at construction. */
  readonly root: HTMLElement;
  /** Renders the current state; safe to call repeatedly. */
  start(): void;
  /** Re-reads the shared world at `hourOfDay` (default: last hour used). */
  refresh(hourOfDay?: number): void;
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
 * Creates the Transportation Center view: a standalone read-only observer
 * panel over the shared live world showing navigation graphs, traffic and
 * congestion, vehicle routes, and public transportation. It consumes the
 * shared simulation and never steps it or runs a competing one; callers
 * drive freshness through {@link TransportationView.refresh}.
 */
export function createTransportationView(
  options: TransportationViewOptions
): TransportationView {
  let hour = options.hourOfDay ?? 12;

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
    const snapshot = readTransportation(options.world, hour);
    const model = buildTransportationPanel(snapshot);

    titleEl.textContent = model.title;
    subtitleEl.textContent = model.subtitle;
    bodyEl.replaceChildren();

    appendHeading(bodyEl, "Navigation graph");
    appendRowList(bodyEl, model.navGraph);

    appendHeading(bodyEl, "Traffic and congestion");
    appendRowList(bodyEl, model.traffic);

    appendHeading(bodyEl, "Vehicle routes");
    appendRowList(bodyEl, model.vehicleRoutes);

    appendHeading(bodyEl, "Public transportation");
    appendRowList(bodyEl, model.transit);
  }

  return {
    root,
    start() {
      render();
    },
    refresh(nextHour?: number) {
      if (nextHour !== undefined) {
        hour = nextHour;
      }
      render();
    },
    destroy() {
      root.remove();
    },
  };
}
