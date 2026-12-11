import { SimulationControls, SPEED_PRESETS } from "./simulation-controls.js";
import {
  BUTTON_CLASS,
  FIELD_CLASS,
  QUIET_LABEL_STYLE,
  SLIDER_CLASS,
  installUiStateStyles,
  surfaceStyle,
} from "../theme.js";

/** Format an hour of day as HH:MM in [0, 24). */
export function formatHour(hour: number): string {
  const totalMinutes = Math.round((((hour % 24) + 24) % 24) * 60);
  const wrapped = totalMinutes % (24 * 60);
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Placement and layout of the control bar; its surface comes from the theme. */
const PANEL_LAYOUT = [
  "position:fixed",
  "left:50%",
  "bottom:12px",
  "transform:translateX(-50%)",
  "z-index:10",
  "display:flex",
  "align-items:center",
  "gap:10px",
  "max-width:calc(100vw - 24px)",
  "flex-wrap:wrap",
  "justify-content:center",
  "padding:8px 12px",
].join(";");

/**
 * Build the on-screen simulation control bar: pause/resume, speed presets,
 * single-step (while paused), and a time-of-day slider with an HH:MM readout.
 *
 * The panel is pure view: every action routes through SimulationControls,
 * and it re-renders from the controls' state whenever they change. It never
 * touches simulation internals directly.
 */
export interface ControlsPanelHandle {
  /** The bar element; the caller attaches it where the bar should appear. */
  readonly element: HTMLDivElement;
  /** Stops the periodic re-render; call when the owning view goes away. */
  stop(): void;
}

export function createControlsPanel(
  controls: SimulationControls
): ControlsPanelHandle {
): HTMLDivElement {
  installUiStateStyles();
  const panel = document.createElement("div");
  panel.style.cssText = `${PANEL_LAYOUT};${surfaceStyle()}`;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Simulation controls");

  // --- Pause / resume ------------------------------------------------------
  const pauseButton = document.createElement("button");
  pauseButton.type = "button";
  pauseButton.className = BUTTON_CLASS;
  // Fixed width so toggling Pause/Resume never reflows the whole bar.
  pauseButton.style.minWidth = "6.5ch";
  pauseButton.addEventListener("click", () => controls.togglePause());

  // --- Single step (only meaningful while paused) --------------------------
  const stepButton = document.createElement("button");
  stepButton.type = "button";
  stepButton.textContent = "Step";
  stepButton.className = BUTTON_CLASS;
  stepButton.addEventListener("click", () => controls.step());

  // --- Speed presets ---------------------------------------------------------
  const speedLabel = document.createElement("label");
  speedLabel.textContent = "Speed";
  speedLabel.setAttribute("for", "sim-speed-select");
  speedLabel.style.cssText = QUIET_LABEL_STYLE;
  const speedSelect = document.createElement("select");
  speedSelect.id = "sim-speed-select";
  speedSelect.className = FIELD_CLASS;
  for (const preset of SPEED_PRESETS) {
    const option = document.createElement("option");
    option.value = String(preset);
    option.textContent = preset === 0.5 ? "½×" : `${preset}×`;
    speedSelect.append(option);
  }
  speedSelect.addEventListener("change", () => {
    controls.setSpeed(Number(speedSelect.value));
  });

  // --- Time of day -----------------------------------------------------------
  const timeLabel = document.createElement("label");
  timeLabel.textContent = "Time";
  timeLabel.setAttribute("for", "sim-time-slider");
  timeLabel.style.cssText = QUIET_LABEL_STYLE;
  const timeSlider = document.createElement("input");
  timeSlider.type = "range";
  timeSlider.id = "sim-time-slider";
  timeSlider.className = SLIDER_CLASS;
  timeSlider.style.width = "8rem";
  timeSlider.min = "0";
  timeSlider.max = "24";
  timeSlider.step = "0.1";
  timeSlider.addEventListener("input", () => {
    controls.setTimeOfDay(Number(timeSlider.value));
  });
  const timeReadout = document.createElement("span");
  timeReadout.style.cssText = "font-variant-numeric:tabular-nums;min-width:4ch";

  panel.append(
    pauseButton,
    stepButton,
    speedLabel,
    speedSelect,
    timeLabel,
    timeSlider,
    timeReadout
  );

  // Re-render all controls from the controller state; called after every
  // change so the UI can never drift from the simulation's real state.
  function render(): void {
    const paused = controls.isPaused;
    pauseButton.textContent = paused ? "Resume" : "Pause";
    pauseButton.setAttribute("aria-pressed", String(paused));
    // Stepping forward one tick is a paused-state operation: while running,
    // the clock supplies ticks on its own, so the button steps in place.
    stepButton.disabled = !paused;
    speedSelect.value = String(controls.currentSpeed);
    timeSlider.value = String(controls.hour);
    timeReadout.textContent = formatHour(controls.hour);
  }

  // The clock keeps ticking while the panel is up, so refresh the time
  // readout and slider position a few times per second as well; discrete
  // control changes re-render immediately through onChange.
  const refreshTimer = window.setInterval(render, 250);
  controls.onChange(render);

  render();
  return {
    element: panel,
    stop() {
      window.clearInterval(refreshTimer);
    },
  };
}
