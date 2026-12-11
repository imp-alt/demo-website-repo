import type { WasteContainerState } from "../../sim/waste/generation/index.js";
import type { LiveWorld } from "../../sim/live-world.js";
import type { PanelRow } from "../../ui/inspection/index.js";
import type { DistrictScheduleEntry } from "../../world/districts/types.js";
import {
  readBuildingsDistricts,
  selectBuilding,
  type BuildingsDistrictsSnapshot,
} from "./model.js";

/** One selectable building row of the inspection list. */
export interface BuildingListItem {
  /** The building entity id this row selects. */
  readonly id: string;
  /** Human-readable row label ("Grocery · market-district"). */
  readonly label: string;
  /** True when the detail section describes this building. */
  readonly selected: boolean;
}

/** Everything the view renders: header lines plus its four content groups. */
export interface BuildingsDistrictsPanelModel {
  /** Fixed view title. */
  readonly title: string;
  /** Hour, population, and building-count summary line. */
  readonly subtitle: string;
  /** Selected building's detail rows, or null when nothing is selectable. */
  readonly buildingDetail: {
    readonly heading: string;
    readonly rows: readonly PanelRow[];
  } | null;
  /** Per-district activity rows at the snapshot hour. */
  readonly districtActivity: readonly PanelRow[];
  /** Per-district operating-schedule rows with the current band marked. */
  readonly schedules: readonly PanelRow[];
  /** Every building as a selectable row, ordered by placement. */
  readonly buildings: readonly BuildingListItem[];
}

const VIEW_TITLE = "Buildings and Districts";

/** Capitalises a placement kind for display ("grocery" → "Grocery"). */
function prettyKind(type: string): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

function formatHour(hour: number): string {
  const totalMinutes = Math.floor((((hour % 24) + 24) % 24) * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatPercent(fraction: number): string {
  return `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
}

function formatBandHour(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

function formatPosition(position: { x: number; y: number; z: number }): string {
  return `(${position.x.toFixed(1)}, ${position.y.toFixed(1)}, ${position.z.toFixed(1)})`;
}

function formatStorage(storage: WasteContainerState | null): string {
  if (storage === null) {
    return "Not tracked here";
  }
  if (storage.total === 0) {
    return `Empty storage (${String(storage.capacity)} units)`;
  }
  return `${String(storage.total)} of ${String(storage.capacity)} stored waste units`;
}

/**
 * Renders one district's full-day bands as a single readable line, marking
 * the band active at the snapshot hour so a person can see where in the day
 * the district sits.
 */
function formatSchedule(
  schedule: readonly DistrictScheduleEntry[],
  hour: number
): string {
  return schedule
    .map((band) => {
      const active = hour >= band.startHour && hour < band.endHour;
      const openMark = band.open ? "" : " (closed)";
      return `${formatBandHour(band.startHour)}–${formatBandHour(band.endHour)} ${band.activity}${openMark}${active ? " ← now" : ""}`;
    })
    .join("; ");
}

/**
 * Pure state→model conversion behind the view: the same snapshot and
 * selection always yield the same sections and rows, so content stays
 * testable without a DOM.
 */
export function buildBuildingsDistrictsPanel(
  snapshot: BuildingsDistrictsSnapshot,
  selectedBuildingId: string | null
): BuildingsDistrictsPanelModel {
  const selected =
    selectedBuildingId === null
      ? null
      : selectBuilding(snapshot, selectedBuildingId);

  const buildingDetail =
    selected === null || selected === undefined
      ? null
      : {
          heading: "Building inspection",
          rows: [
            { label: "Id", value: selected.id },
            { label: "Type", value: prettyKind(selected.type) },
            { label: "District", value: selected.districtId },
            { label: "Capacity", value: String(selected.capacity) },
            {
              label: "Presence near entrance",
              value: `${String(selected.citizensAtEntrance)} citizen(s) within range`,
            },
            { label: "Stored stock", value: formatStorage(selected.storage) },
            { label: "Position", value: formatPosition(selected.position) },
            ...snapshot.districts
              .filter((district) => district.id === selected.districtId)
              .flatMap((district) => [
                {
                  label: "District now",
                  value: `${district.activity} · ${formatPercent(district.level)} busy · ${district.open ? "open" : "closed"}`,
                },
              ]),
          ],
        };

  const districtActivity: PanelRow[] = snapshot.districts.map((district) => ({
    label: `${prettyKind(district.kind)} · ${district.id}`,
    value: `${district.activity} · ${formatPercent(district.level)} busy · ${district.open ? "open" : "closed"} · ${String(district.citizensWithinBlocks)} citizens here${district.cleanliness === null ? "" : ` · cleanliness ${String(Math.round(district.cleanliness))}`}`,
  }));

  const schedules: PanelRow[] = snapshot.districts.map((district) => ({
    label: `${prettyKind(district.kind)} · ${district.id}`,
    value: formatSchedule(district.schedule, snapshot.hour),
  }));

  const buildings: BuildingListItem[] = snapshot.buildings.map((building) => ({
    id: building.id,
    label: `${prettyKind(building.type)} · ${building.districtId}`,
    selected: selected?.id === building.id,
  }));

  return {
    title: VIEW_TITLE,
    subtitle: `hour ${formatHour(snapshot.hour)} · ${String(snapshot.buildingCount)} buildings · ${String(snapshot.population)} residents`,
    buildingDetail,
    districtActivity,
    schedules,
    buildings,
  };
}

/** Options for the Buildings and Districts view. */
export interface BuildingsDistrictsViewOptions {
  /** The shared assembled world this view observes. */
  readonly world: LiveWorld;
  /** Initial hour-of-day reading before the first refresh; defaults to noon. */
  readonly hourOfDay?: number;
  /** Element the view attaches to; defaults to `document.body`. */
  readonly parent?: HTMLElement;
}

/** A mounted Buildings and Districts view over the shared world. */
export interface BuildingsDistrictsView {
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

const LIST_STYLE =
  "margin:4px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px";

const BUTTON_STYLE = [
  "font:inherit",
  "text-align:left",
  "padding:3px 8px",
  "border-radius:6px",
  "border:1px solid rgba(255,255,255,0.25)",
  "background:transparent",
  "color:#ffffff",
  "cursor:pointer",
].join(";");

const SELECTED_BUTTON_STYLE = BUTTON_STYLE.replace(
  "background:transparent",
  "background:rgba(255,255,255,0.18)"
);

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
 * Creates the Buildings and Districts view: a standalone observer panel
 * over the shared live world showing building inspection, derived
 * occupancy, wired inventories, district operating schedules, and district
 * activity. Builds all DOM synchronously and never steps the simulation —
 * callers drive freshness through {@link BuildingsDistrictsView.refresh}.
 */
export function createBuildingsDistrictsView(
  options: BuildingsDistrictsViewOptions
): BuildingsDistrictsView {
  let hour = options.hourOfDay ?? 12;
  let selectedBuildingId: string | null = null;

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
    const snapshot = readBuildingsDistricts(options.world, hour);
    // A stale selection (e.g. after a world reset) falls back to the first
    // building so the detail section always describes something real.
    if (selectBuilding(snapshot, selectedBuildingId ?? "") === null) {
      selectedBuildingId = snapshot.buildings[0]?.id ?? null;
    }
    const model = buildBuildingsDistrictsPanel(snapshot, selectedBuildingId);

    titleEl.textContent = model.title;
    subtitleEl.textContent = model.subtitle;
    bodyEl.replaceChildren();

    if (model.buildingDetail !== null) {
      appendHeading(bodyEl, model.buildingDetail.heading);
      appendRowList(bodyEl, model.buildingDetail.rows);
    }

    appendHeading(bodyEl, "Occupancy");
    const occupancyNote = document.createElement("p");
    occupancyNote.textContent =
      "Presence counts are derived from citizen positions near each building door; the shared world records no enter/exit events.";
    bodyEl.append(occupancyNote);

    appendHeading(bodyEl, "Inventories");
    const inventoryNote = document.createElement("p");
    inventoryNote.textContent =
      "The shared world tracks stored waste stock per building; other inventories are not tracked here.";
    bodyEl.append(inventoryNote);

    appendHeading(bodyEl, "Operating schedules");
    appendRowList(bodyEl, model.schedules);

    appendHeading(bodyEl, "District activity");
    appendRowList(bodyEl, model.districtActivity);

    appendHeading(bodyEl, "Buildings");
    const list = document.createElement("ul");
    list.style.cssText = LIST_STYLE;
    for (const item of model.buildings) {
      const entry = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = item.label;
      button.setAttribute("aria-label", `Inspect ${item.label}`);
      button.style.cssText = item.selected
        ? SELECTED_BUTTON_STYLE
        : BUTTON_STYLE;
      if (item.selected) {
        button.setAttribute("aria-current", "true");
      }
      button.addEventListener("click", () => {
        selectedBuildingId = item.id;
        render();
      });
      entry.append(button);
      list.append(entry);
    }
    bodyEl.append(list);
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
