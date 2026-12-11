import type { LiveWorld } from "../../sim/live-world.js";
import type { PanelRow } from "../../ui/inspection/index.js";
import {
  readMunicipalServices,
  type MunicipalServicesSnapshot,
} from "./model.js";

/** Everything the Municipal Services view renders: header plus four groups. */
export interface MunicipalServicesPanelModel {
  /** Fixed view title. */
  readonly title: string;
  /** Container, cleanliness, and coverage summary line. */
  readonly subtitle: string;
  /** Storage totals, overflow, and the waste shuttle's route state. */
  readonly waste: readonly PanelRow[];
  /** Electricity and water supply lines, outage history. */
  readonly utilities: readonly PanelRow[];
  /** City cleanliness plus one row per district's condition. */
  readonly environment: readonly PanelRow[];
  /** Derived service coverage over the city's districts. */
  readonly coverage: readonly PanelRow[];
}

const VIEW_TITLE = "Municipal Services";

/** District environment rows surfaced before the rest of the list. */
const WORST_CLEANLINESS_COUNT = 3;

function formatPercent(fraction: number): string {
  return `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
}

function formatScore(score: number): string {
  return `${String(Math.round(score))}/100`;
}

function formatPosition(position: { x: number; y: number; z: number }): string {
  return `(${position.x.toFixed(1)}, ${position.y.toFixed(1)}, ${position.z.toFixed(1)})`;
}

function fillShare(held: number, capacity: number): string {
  if (capacity <= 0) {
    return "no capacity registered";
  }
  return `${formatPercent(held / capacity)} full (${String(held)} of ${String(capacity)} units)`;
}

/**
 * Pure state→model conversion behind the view: the same snapshot always
 * yields the same sections and rows, so content stays testable without a
 * DOM. Every figure comes straight from the shared simulation's reads;
 * empty containers, an idle grid, and uncovered districts are valid
 * readings, not errors.
 */
export function buildMunicipalServicesPanel(
  snapshot: MunicipalServicesSnapshot
): MunicipalServicesPanelModel {
  // --- Waste ---------------------------------------------------------------
  const waste: PanelRow[] = [
    {
      label: "Storage network",
      value: `${String(snapshot.waste.buildingStorageCount)} building storages · ${String(snapshot.waste.publicBinCount)} public bins`,
    },
    {
      label: "Waste held",
      value: fillShare(snapshot.waste.totalHeld, snapshot.waste.totalCapacity),
    },
    {
      label: "Overflow refused",
      value:
        snapshot.waste.totalRefusedUnits > 0
          ? `${String(snapshot.waste.totalRefusedUnits)} units refused across ${String(snapshot.waste.overflowingContainers.length)} full container${snapshot.waste.overflowingContainers.length === 1 ? "" : "s"}`
          : "none — every container accepts deposits",
    },
  ];
  if (snapshot.waste.shuttles.length === 0) {
    waste.push({
      label: "Collection",
      value: "no waste shuttle on the road network",
    });
  }
  for (const shuttle of snapshot.waste.shuttles) {
    waste.push({
      label: `Shuttle · ${shuttle.id}`,
      value: `${shuttle.state} at ${formatPosition(shuttle.position)} → ${formatPosition(shuttle.destination)}`,
    });
  }

  // --- Utilities -------------------------------------------------------------
  const utilities: PanelRow[] = [];
  for (const supply of snapshot.utilities.supplies) {
    utilities.push({
      label: supply.utilityId === "electricity" ? "Electricity" : "Water",
      value: `capacity ${supply.capacity.toFixed(1)}/s · available ${supply.available.toFixed(1)}/s · availability ${formatPercent(supply.availability)} · unmet demand ${String(supply.unmetDemand)}`,
    });
  }
  utilities.push({
    label: "Buildings online",
    value:
      `${String(snapshot.utilities.registeredBuildings - snapshot.utilities.nonOperationalBuildings)} of ${String(snapshot.utilities.registeredBuildings)}` +
      (snapshot.utilities.nonOperationalBuildings > 0
        ? ` — ${String(snapshot.utilities.nonOperationalBuildings)} non-operational`
        : ""),
  });
  if (snapshot.utilities.activeOutages.length > 0) {
    utilities.push({
      label: "Active outage",
      value: snapshot.utilities.activeOutages.join(", "),
    });
  } else {
    utilities.push({
      label: "Outage history",
      value:
        snapshot.utilities.outages.length === 0
          ? "no outages recorded"
          : `${String(snapshot.utilities.outages.length)} past outage${snapshot.utilities.outages.length === 1 ? "" : "s"}, all restored`,
    });
  }

  // --- Environment --------------------------------------------------------------
  const environment: PanelRow[] = [
    {
      label: "City cleanliness",
      value: formatScore(snapshot.environment.cityCleanliness),
    },
  ];
  const dirtiest = [...snapshot.environment.districts]
    .sort(
      (a, b) =>
        a.cleanliness - b.cleanliness ||
        a.districtId.localeCompare(b.districtId)
    )
    .slice(0, WORST_CLEANLINESS_COUNT);
  for (const district of dirtiest) {
    environment.push({
      label: `District · ${district.districtId}`,
      value: `cleanliness ${formatScore(district.cleanliness)} · ${String(district.wasteHeld)} waste units held in ${String(district.containerCount)} container${district.containerCount === 1 ? "" : "s"}`,
    });
  }
  if (snapshot.environment.districts.length === 0) {
    environment.push({
      label: "Districts",
      value: "no district registered — the city metric stays fully clean",
    });
  }

  // --- Coverage -------------------------------------------------------------------
  const coverage: PanelRow[] = [];
  let coveredTotal = 0;
  let buildingsTotal = 0;
  for (const district of snapshot.coverage.districts) {
    coveredTotal += district.coveredBuildings;
    buildingsTotal += district.buildingCount;
    coverage.push({
      label: `District · ${district.districtId}`,
      value:
        `${String(district.coveredBuildings)} of ${String(district.buildingCount)} buildings covered` +
        (district.uncovered
          ? " — no service reaches this district"
          : ` · ${formatPercent(district.coverage)}`),
    });
  }
  coverage.push({
    label: "Citywide",
    value:
      buildingsTotal === 0
        ? "no generated placements to cover"
        : `${formatPercent(coveredTotal / buildingsTotal)} of ${String(buildingsTotal)} buildings covered by both utilities and waste collection`,
  });
  if (snapshot.coverage.uncoveredDistricts.length > 0) {
    coverage.push({
      label: "Uncovered",
      value: snapshot.coverage.uncoveredDistricts
        .map((row) => row.districtId)
        .join(", "),
    });
  }

  return {
    title: VIEW_TITLE,
    subtitle: `${String(snapshot.waste.containers.length)} containers · cleanliness ${formatScore(snapshot.environment.cityCleanliness)} · ${formatPercent(buildingsTotal === 0 ? 0 : coveredTotal / buildingsTotal)} coverage`,
    waste,
    utilities,
    environment,
    coverage,
  };
}

/** Options for the Municipal Services view. */
export interface MunicipalServicesViewOptions {
  /** The shared assembled world this view observes. */
  readonly world: LiveWorld;
  /** Element the view attaches to; defaults to `document.body`. */
  readonly parent?: HTMLElement;
}

/** A mounted Municipal Services view over the shared world. */
export interface MunicipalServicesView {
  /** The view's root element, attached to the parent at construction. */
  readonly root: HTMLElement;
  /** Renders the current state; safe to call repeatedly. */
  start(): void;
  /** Re-reads the shared world's live state. */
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
 * Creates the Municipal Services view: a standalone read-only observer
 * panel over the shared live world showing waste storage and collection,
 * electricity and water supply, environmental cleanliness, and derived
 * per-district service coverage. It consumes the shared simulation and
 * never steps it or runs a competing one; callers drive freshness through
 * {@link MunicipalServicesView.refresh}.
 */
export function createMunicipalServicesView(
  options: MunicipalServicesViewOptions
): MunicipalServicesView {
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
    const snapshot = readMunicipalServices(options.world);
    const model = buildMunicipalServicesPanel(snapshot);

    titleEl.textContent = model.title;
    subtitleEl.textContent = model.subtitle;
    bodyEl.replaceChildren();

    appendHeading(bodyEl, "Waste collection");
    appendRowList(bodyEl, model.waste);

    appendHeading(bodyEl, "Utilities");
    appendRowList(bodyEl, model.utilities);

    appendHeading(bodyEl, "Environment");
    appendRowList(bodyEl, model.environment);

    appendHeading(bodyEl, "Service coverage");
    appendRowList(bodyEl, model.coverage);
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
