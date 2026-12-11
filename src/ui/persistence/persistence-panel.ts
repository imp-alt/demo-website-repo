import {
  MAX_POPULATION,
  MIN_POPULATION,
  parsePopulationInput,
  parseSeedInput,
} from "./save-load.js";

/** The result an action reports back to the panel for its status readout. */
export interface PanelOutcome {
  readonly ok: boolean;
  readonly message: string;
}

/**
 * The behaviours the panel routes through; main.ts supplies them over the
 * src/persist APIs. An action that navigates the page still reports an
 * outcome so failures (e.g. no saved world) stay visible.
 */
export interface PersistenceActions {
  /** Persist the current world snapshot. */
  save(): PanelOutcome;
  /** Restore the saved world, navigating to regenerate it. */
  load(): PanelOutcome;
  /** Clear the saved world and regenerate the default city. */
  reset(): PanelOutcome;
  /** Regenerate a world from an explicit seed and population. */
  regenerate(seed: number, population: number): PanelOutcome;
}

/** Values the input fields start from, mirroring the running world. */
export interface PersistencePanelOptions {
  readonly seed: number;
  readonly population: number;
}

const PANEL_STYLE = [
  "position:fixed",
  "top:12px",
  "right:12px",
  "z-index:10",
  "display:flex",
  "flex-direction:column",
  "gap:8px",
  "max-width:min(320px, calc(100vw - 24px))",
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
  "flex-wrap:wrap",
].join(";");

const CONTROL_STYLE = [
  "font:inherit",
  "color:inherit",
  "background:rgba(255,255,255,0.12)",
  "border:1px solid rgba(255,255,255,0.3)",
  "border-radius:6px",
  "padding:4px 10px",
  "cursor:pointer",
].join(";");

const INPUT_STYLE = [
  "font:inherit",
  "color:inherit",
  "background:rgba(255,255,255,0.12)",
  "border:1px solid rgba(255,255,255,0.3)",
  "border-radius:6px",
  "padding:4px 6px",
  "width:7ch",
].join(";");

/**
 * Build the save/load/reset panel: Save, Load, and Reset buttons, a
 * population and seed pair of inputs, a New World button, and a status
 * readout that states every outcome a person can act on.
 *
 * The panel is pure view: actions route through PersistenceActions, input
 * validation refuses bad values with a visible reason, and it never touches
 * simulation or storage internals directly.
 */
export function createPersistencePanel(
  actions: PersistenceActions,
  options: PersistencePanelOptions
): HTMLDivElement {
  const panel = document.createElement("div");
  panel.style.cssText = PANEL_STYLE;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "World persistence");

  function setStatus(message: string): void {
    status.textContent = message;
  }

  // --- Status -------------------------------------------------------------------
  const status = document.createElement("span");
  status.setAttribute("aria-live", "polite");
  status.style.cssText = "min-height:1.4em";

  // --- Save / Load / Reset ---------------------------------------------------
  const saveButton = document.createElement("button");
  saveButton.type = "button";
  saveButton.textContent = "Save";
  saveButton.style.cssText = CONTROL_STYLE;
  saveButton.addEventListener("click", () => setStatus(actions.save().message));

  const loadButton = document.createElement("button");
  loadButton.type = "button";
  loadButton.textContent = "Load";
  loadButton.style.cssText = CONTROL_STYLE;
  loadButton.addEventListener("click", () => {
    const outcome = actions.load();
    if (!outcome.ok) {
      setStatus(outcome.message);
    }
  });

  const resetButton = document.createElement("button");
  resetButton.type = "button";
  resetButton.textContent = "Reset";
  resetButton.style.cssText = CONTROL_STYLE;
  resetButton.addEventListener("click", () => {
    setStatus(actions.reset().message);
  });

  const savedRow = document.createElement("div");
  savedRow.style.cssText = ROW_STYLE;
  savedRow.append(saveButton, loadButton, resetButton);

  // --- Population + seed ------------------------------------------------------
  const populationLabel = document.createElement("label");
  populationLabel.textContent = "Population";
  populationLabel.setAttribute("for", "world-population-input");
  const populationInput = document.createElement("input");
  populationInput.type = "number";
  populationInput.id = "world-population-input";
  populationInput.min = String(MIN_POPULATION);
  populationInput.max = String(MAX_POPULATION);
  populationInput.step = "1";
  populationInput.value = String(options.population);
  populationInput.style.cssText = INPUT_STYLE;

  const seedLabel = document.createElement("label");
  seedLabel.textContent = "Seed";
  seedLabel.setAttribute("for", "world-seed-input");
  const seedInput = document.createElement("input");
  seedInput.type = "number";
  seedInput.id = "world-seed-input";
  seedInput.min = "1";
  seedInput.step = "1";
  seedInput.value = String(options.seed);
  seedInput.style.cssText = INPUT_STYLE;

  const worldButton = document.createElement("button");
  worldButton.type = "button";
  worldButton.textContent = "New World";
  worldButton.style.cssText = CONTROL_STYLE;
  worldButton.addEventListener("click", () => {
    const population = parsePopulationInput(populationInput.value);
    if (!population.ok) {
      setStatus(population.reason);
      return;
    }
    const seed = parseSeedInput(seedInput.value);
    if (!seed.ok) {
      setStatus(seed.reason);
      return;
    }
    const outcome = actions.regenerate(seed.value, population.value);
    if (!outcome.ok) {
      setStatus(outcome.message);
    }
  });

  const worldRow = document.createElement("div");
  worldRow.style.cssText = ROW_STYLE;
  worldRow.append(
    populationLabel,
    populationInput,
    seedLabel,
    seedInput,
    worldButton
  );

  panel.append(savedRow, worldRow, status);
  return panel;
}
