import type { BuildingState, CitizenState } from "../../inspect/types.js";
import type { ActivityRecord } from "../../sim/history/index.js";
import {
  BUTTON_CLASS,
  DENSE_FONT,
  PANEL_MUTED,
  installUiStateStyles,
  surfaceStyle,
} from "../theme.js";
import type { InspectionContext } from "./source.js";

/** One labelled line of panel content. */
export interface PanelRow {
  readonly label: string;
  readonly value: string;
}

/** One titled group of rows; `emptyNote` replaces rows when there are none. */
export interface PanelSection {
  readonly heading: string;
  readonly rows: readonly PanelRow[];
  readonly emptyNote?: string;
}

/** Everything the panel renders for one selected entity. */
export interface InspectionPanelModel {
  readonly title: string;
  readonly subtitle: string;
  readonly sections: readonly PanelSection[];
}

/** The entity the panel describes: a citizen with history, or a building. */
export type InspectionSubject =
  | {
      readonly kind: "citizen";
      readonly state: CitizenState;
      /** Recent activities, newest first, as the history tracker reports them. */
      readonly history: readonly ActivityRecord[];
    }
  | {
      readonly kind: "building";
      readonly state: BuildingState;
    };

const EMPTY_HISTORY_NOTE = "No recent activity recorded.";

/** Occupant ids listed inline before the rest collapse into a count. */
const MAX_LISTED_OCCUPANTS = 8;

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

function contextSubtitle(context: InspectionContext): string {
  return `tick ${String(context.tick)} · ${formatHour(context.hourOfDay)} · clock ${context.clockState} · ${String(context.tickRate)}/s`;
}

/** Capitalises a placement kind for display ("grocery" → "Grocery"). */
function prettyKind(type: string): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

function formatOccupants(state: BuildingState): string {
  const listed = state.occupants.slice(0, MAX_LISTED_OCCUPANTS).join(", ");
  const hidden = state.occupants.length - MAX_LISTED_OCCUPANTS;
  if (state.occupants.length === 0) {
    return "Nobody inside";
  }
  return hidden > 0 ? `${listed} +${String(hidden)} more` : listed;
}

/**
 * The citizen's reason for their current state: the activity they pursue,
 * else their most pressing unmet need, else satisfaction. Derived only from
 * reported entity fields — never invented.
 */
function citizenReason(state: CitizenState): string {
  if (state.currentActivity !== null && state.currentActivity !== "idle") {
    return `Pursuing "${state.currentActivity}"`;
  }
  let topNeed: string | null = null;
  let topValue = 0;
  for (const [key, value] of Object.entries(state.needs)) {
    if (value > topValue) {
      topNeed = key;
      topValue = value;
    }
  }
  if (topNeed !== null) {
    return `"${topNeed}" is the most pressing need (${formatPercent(topValue)})`;
  }
  return "All needs satisfied";
}

function citizenSections(
  subject: Extract<InspectionSubject, { kind: "citizen" }>
): readonly PanelSection[] {
  const { state, history } = subject;
  const historyRows: readonly PanelRow[] = history.map((record) => ({
    label: `+${String(Math.round(record.time))}s`,
    value:
      record.buildingId === null
        ? record.activityId
        : `${record.activityId} · ${record.buildingId}`,
  }));
  return [
    {
      heading: "Who",
      rows: [
        { label: "Name", value: state.name },
        { label: "Id", value: state.id },
        {
          label: "Money",
          value: `${String(state.money.amount)} ${state.money.currency}`,
        },
      ],
    },
    {
      heading: "Where",
      rows: [
        {
          label: "Home",
          value: state.homeBuildingId ?? "Unassigned",
        },
        {
          label: "Work",
          value: state.workBuildingId ?? "Unemployed",
        },
        { label: "Position", value: formatPosition(state.position) },
      ],
    },
    {
      heading: "What",
      rows: [
        {
          label: "Activity",
          value: state.currentActivity ?? "Idle",
        },
      ],
    },
    {
      heading: "Why",
      rows: [{ label: "Reason", value: citizenReason(state) }],
    },
    {
      heading: "Needs",
      rows: Object.entries(state.needs).map(([key, value]) => ({
        label: prettyKind(key),
        value: formatPercent(value),
      })),
      ...(Object.keys(state.needs).length === 0
        ? { emptyNote: "No needs tracked." }
        : {}),
    },
    {
      heading: "History",
      rows: historyRows,
      ...(historyRows.length === 0 ? { emptyNote: EMPTY_HISTORY_NOTE } : {}),
    },
  ];
}

function buildingSections(state: BuildingState): readonly PanelSection[] {
  return [
    {
      heading: "Who",
      rows: [
        { label: "Type", value: prettyKind(state.type) },
        { label: "Id", value: state.id },
        {
          label: "Occupancy",
          value: `${String(state.occupants.length)} of ${String(state.capacity)}`,
        },
      ],
    },
    {
      heading: "Where",
      rows: [{ label: "Position", value: formatPosition(state.position) }],
    },
    {
      heading: "What",
      rows: [
        { label: "Inside", value: formatOccupants(state) },
        { label: "Inventory", value: "Not tracked here" },
        { label: "Schedule", value: "Not tracked here" },
      ],
    },
  ];
}

/**
 * Pure state→model conversion behind the panel: the same input always yields
 * the same sections and rows, so content stays testable without a DOM.
 */
export function buildInspectionPanel(
  subject: InspectionSubject,
  context: InspectionContext
): InspectionPanelModel {
  if (subject.kind === "citizen") {
    return {
      title: subject.state.name,
      subtitle: `Citizen · ${contextSubtitle(context)}`,
      sections: citizenSections(subject),
    };
  }
  return {
    title: prettyKind(subject.state.type),
    subtitle: `Building · ${contextSubtitle(context)}`,
    sections: buildingSections(subject.state),
  };
}

/** Options for the floating inspection panel. */
export interface InspectionPanelOptions {
  /** Element the panel attaches to; defaults to `document.body`. */
  readonly parent?: HTMLElement;
  /** Fires when the user closes the panel with its button. */
  readonly onClose?: () => void;
}

/**
 * The fixed-position inspection panel showing who/where/what/why/needs/
 * history for the selected entity.
 *
 * Real page content: a labelled region with a named close button, never
 * `aria-hidden`, width-capped so it cannot cause horizontal scroll. Like the
 * perf overlay it is created through JS, keeping index.html untouched.
 */
export class InspectionPanel {
  private readonly root: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly bodyEl: HTMLElement;

  constructor(options: InspectionPanelOptions = {}) {
    installUiStateStyles();
    this.root = document.createElement("aside");
    this.root.setAttribute("role", "region");
    this.root.setAttribute("aria-label", "Inspection panel");
    // Anchored top-left: the persistence panel owns the top-right corner,
    // so selection never covers save/load controls.
    this.root.style.cssText = [
      "position:fixed",
      "top:8px",
      "left:8px",
      "z-index:10",
      "display:none",
      "box-sizing:border-box",
      "max-width:min(21rem, calc(100vw - 16px))",
      "max-height:calc(100vh - 16px)",
      "overflow-y:auto",
      "overflow-wrap:anywhere",
      "padding:10px 12px",
      surfaceStyle(DENSE_FONT),
    ].join(";");

    const header = document.createElement("div");
    header.style.cssText = "display:flex;align-items:flex-start;gap:8px";

    const titles = document.createElement("div");
    titles.style.cssText = "flex:1 1 auto;min-width:0";
    this.titleEl = document.createElement("h2");
    this.titleEl.style.cssText =
      "margin:0;font-size:14px;font-weight:600;line-height:1.3";
    this.subtitleEl = document.createElement("p");
    this.subtitleEl.style.cssText = `margin:2px 0 0;font-size:11px;color:${PANEL_MUTED}`;
    titles.append(this.titleEl, this.subtitleEl);

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.textContent = "Close";
    closeButton.setAttribute("aria-label", "Close inspection panel");
    closeButton.className = BUTTON_CLASS;
    closeButton.style.cssText = "flex:0 0 auto;padding:2px 8px;font-size:12px";
    closeButton.addEventListener("click", () => {
      this.render(null);
      options.onClose?.();
    });

    header.append(titles, closeButton);
    this.bodyEl = document.createElement("div");
    this.root.append(header, this.bodyEl);
    (options.parent ?? document.body).append(this.root);
  }

  /** Shows `model`, or hides the panel when passed null. */
  render(model: InspectionPanelModel | null): void {
    if (model === null) {
      this.root.style.display = "none";
      return;
    }
    this.titleEl.textContent = model.title;
    this.subtitleEl.textContent = model.subtitle;
    this.bodyEl.replaceChildren();
    for (const section of model.sections) {
      const heading = document.createElement("h3");
      heading.textContent = section.heading;
      heading.style.cssText = `margin:12px 0 4px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:${PANEL_MUTED}`;
      this.bodyEl.append(heading);
      if (section.rows.length === 0 && section.emptyNote !== undefined) {
        const note = document.createElement("p");
        note.textContent = section.emptyNote;
        note.style.cssText = `margin:0;color:${PANEL_MUTED}`;
        this.bodyEl.append(note);
        continue;
      }
      const list = document.createElement("dl");
      list.style.cssText =
        "margin:0;display:grid;grid-template-columns:auto 1fr;gap:2px 12px";
      for (const row of section.rows) {
        const term = document.createElement("dt");
        term.textContent = row.label;
        term.style.cssText = `color:${PANEL_MUTED};white-space:nowrap`;
        const detail = document.createElement("dd");
        detail.textContent = row.value;
        detail.style.cssText = "margin:0";
        list.append(term, detail);
      }
      this.bodyEl.append(list);
    }
    this.root.style.display = "block";
  }
}
