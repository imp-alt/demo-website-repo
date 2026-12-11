/**
 * Design tokens for the management panels in `src/ui` — the simulation
 * control bar, the persistence panel, and the inspection panel — so the
 * three overlays read as one surface language over the city view.
 *
 * Panels compose their inline layout styles from these tokens. The shared
 * look of interactive controls lives in the stylesheet installed by
 * `installUiStateStyles()`, because inline styles cannot express `:hover`,
 * `:focus-visible`, or `:disabled`.
 */

/** One dark scrim, text pair, radius, and elevation for every panel. */
export const PANEL_SURFACE = "rgba(14,17,25,0.8)";
export const PANEL_TEXT = "#f4f6fa";
export const PANEL_MUTED = "rgba(244,246,250,0.68)";
export const PANEL_RADIUS = "10px";
export const CONTROL_RADIUS = "6px";
export const PANEL_SHADOW = "0 2px 12px rgba(0,0,0,0.35)";

/** Type scale: standard UI text, dense reference text, quiet micro labels. */
export const UI_FONT = "13px/1.45 system-ui, sans-serif";
export const DENSE_FONT = "12px/1.5 system-ui, sans-serif";

/** Uppercase micro label sitting beside a control (Speed, Population…). */
export const QUIET_LABEL_STYLE = [
  "font-size:11px",
  "font-weight:600",
  "text-transform:uppercase",
  "letter-spacing:0.06em",
  `color:${PANEL_MUTED}`,
].join(";");

const CONTROL_SURFACE = "rgba(255,255,255,0.1)";
const CONTROL_BORDER = "rgba(255,255,255,0.22)";
const CONTROL_HOVER_SURFACE = "rgba(255,255,255,0.18)";
const CONTROL_ACTIVE_SURFACE = "rgba(255,255,255,0.24)";
const CONTROL_PADDING = "4px 10px";
const CONTROL_HOVER_BORDER = "rgba(255,255,255,0.36)";
const FOCUS_RING = "#a5c8ff";
const ACCENT = "#a5c8ff";

/** Class names referencing the injected control-state stylesheet. */
export const BUTTON_CLASS = "mgmt-btn";
export const FIELD_CLASS = "mgmt-field";
export const SLIDER_CLASS = "mgmt-slider";

const STATE_SHEET_ID = "ui-panel-states";

/**
 * Injects the shared control-state rules once per document; every panel
 * calls it before adding controls, and repeat installs are ignored.
 */
export function installUiStateStyles(): void {
  if (document.getElementById(STATE_SHEET_ID) !== null) {
    return;
  }
  const style = document.createElement("style");
  style.id = STATE_SHEET_ID;
  style.textContent = [
    `.${BUTTON_CLASS},.${FIELD_CLASS} {`,
    "  transition: background-color 140ms ease, border-color 140ms ease;",
    "}",
    `.${BUTTON_CLASS} {`,
    "  font:inherit;",
    "  color:inherit;",
    `  background-color:${CONTROL_SURFACE};`,
    `  border:1px solid ${CONTROL_BORDER};`,
    `  border-radius:${CONTROL_RADIUS};`,
    `  padding:${CONTROL_PADDING};`,
    "  cursor:pointer;",
    "}",
    `.${FIELD_CLASS} {`,
    "  font:inherit;",
    "  color:inherit;",
    `  background-color:${CONTROL_SURFACE};`,
    `  border:1px solid ${CONTROL_BORDER};`,
    `  border-radius:${CONTROL_RADIUS};`,
    "  padding:4px 8px;",
    "}",
    `.${SLIDER_CLASS} {`,
    "  cursor:pointer;",
    `  accent-color:${ACCENT};`,
    "}",
    // The state layer lives only here, keyed off the classes above, so
    // panels never repeat hover/focus/disabled rules in cssText.
    `.${BUTTON_CLASS}:hover:not(:disabled),`,
    `.${FIELD_CLASS}:hover {`,
    `  background-color:${CONTROL_HOVER_SURFACE};`,
    `  border-color:${CONTROL_HOVER_BORDER};`,
    "}",
    `.${BUTTON_CLASS}:active:not(:disabled) {`,
    `  background-color:${CONTROL_ACTIVE_SURFACE};`,
    "}",
    `.${BUTTON_CLASS}:focus-visible,`,
    `.${FIELD_CLASS}:focus-visible,`,
    `.${SLIDER_CLASS}:focus-visible {`,
    `  outline:2px solid ${FOCUS_RING};`,
    "  outline-offset:1px;",
    "}",
    `.${BUTTON_CLASS}:disabled {`,
    "  opacity:0.45;",
    "  cursor:default;",
    "}",
    "@media (prefers-reduced-motion: reduce) {",
    `  .${BUTTON_CLASS},.${FIELD_CLASS} {`,
    "    transition:none;",
    "  }",
    "}",
  ].join("\n");
  document.head.append(style);
}

/** Composes the shared panel-surface declarations, with an optional type scale. */
export function surfaceStyle(font: string = UI_FONT): string {
  return [
    `background:${PANEL_SURFACE}`,
    `color:${PANEL_TEXT}`,
    "color-scheme:dark",
    `border-radius:${PANEL_RADIUS}`,
    `box-shadow:${PANEL_SHADOW}`,
    `font:${font}`,
  ].join(";");
}
