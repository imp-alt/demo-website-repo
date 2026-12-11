import { OverlayManager } from "./manager.js";
import {
  OVERLAY_SYSTEM_IDS,
  OVERLAY_SYSTEM_LABELS,
  type OverlaySystemId,
} from "./types.js";

const PANEL_STYLE = [
  "position:fixed",
  "left:12px",
  "bottom:12px",
  "z-index:10",
  "display:flex",
  "flex-direction:column",
  "gap:6px",
  "padding:8px 12px",
  "border-radius:10px",
  "background:rgba(12,16,24,0.72)",
  "color:#ffffff",
  "font:13px/1.4 system-ui,sans-serif",
  "box-shadow:0 2px 10px rgba(0,0,0,0.35)",
].join(";");

const ROW_STYLE = [
  "display:flex",
  "align-items:center",
  "gap:6px",
  "cursor:pointer",
].join(";");

const LEGEND_STYLE = [
  "margin:0",
  "font:11px/1.3 system-ui,sans-serif",
  "opacity:0.75",
].join(";");

/**
 * Builds the overlay toggle panel: one labelled checkbox per simulation
 * system plus a one-line colour legend. Pure view — every toggle routes
 * through the OverlayManager, and `onToggle` lets the caller refresh
 * snapshots immediately (e.g. while the simulation is paused).
 */
export function createOverlayPanel(
  manager: OverlayManager,
  onToggle?: (systemId: OverlaySystemId) => void
): HTMLDivElement {
  const panel = document.createElement("div");
  panel.style.cssText = PANEL_STYLE;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Simulation overlays");

  for (const systemId of OVERLAY_SYSTEM_IDS) {
    const row = document.createElement("label");
    row.style.cssText = ROW_STYLE;

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = `overlay-toggle-${systemId}`;
    checkbox.checked = manager.isEnabled(systemId);
    checkbox.addEventListener("change", () => {
      manager.setEnabled(systemId, checkbox.checked);
      onToggle?.(systemId);
    });

    const text = document.createElement("span");
    text.textContent = OVERLAY_SYSTEM_LABELS[systemId];

    row.append(checkbox, text);
    panel.append(row);
  }

  const legend = document.createElement("p");
  legend.style.cssText = LEGEND_STYLE;
  legend.textContent = "Colour shows calm (green) to stressed (red).";
  panel.append(legend);

  return panel;
}
