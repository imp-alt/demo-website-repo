import type { LiveWorld } from "../sim/live-world.js";
import { buildScenarioPanel, type ScenarioPanelModel } from "./model.js";
import { SCENARIOS } from "./registry.js";
import { ScenarioRunner } from "./runner.js";
import type { Scenario } from "./types.js";

// A backgrounded tab returns one huge elapsed gap; clamping it keeps the
// fixed-tick clock from firing a catch-up storm of full-population steps.
const MAX_FRAME_SECONDS = 0.25;

// The panel re-reads the runner a few times a second, matching the other
// observatory views' refresh cadence: frequent enough to feel live.
const REFRESH_INTERVAL_MS = 250;

const CARD_STYLE = [
  "background:#ffffff",
  "border:1px solid #d4d9df",
  "border-radius:10px",
  "padding:12px 14px",
  "min-width:0",
].join(";");

const MUTED_STYLE = "color:#57606a;font-size:13px;margin:4px 0 0";

const TOOL_BUTTON_STYLE = [
  "font:inherit",
  "font-size:13px",
  "color:inherit",
  "background:#f6f8fa",
  "border:1px solid #d4d9df",
  "border-radius:6px",
  "padding:4px 10px",
  "cursor:pointer",
].join(";");

export interface ScenariosViewOptions {
  /** The shared assembled world scenarios run against. */
  readonly world: LiveWorld;
}

/** A mounted demonstration-scenarios view; start() reveals it. */
export interface ScenariosView {
  start(): void;
  /** Detaches the runner from the clock, stops the loop, and removes the view. */
  destroy(): void;
}

/**
 * Creates the demonstration-mode view: a catalog of the eight §23
 * scenarios over the shared world. Each card starts a genuine run — the
 * scenario pins the city hour, pulls real levers, and its observations
 * stream into a bounded timeline as the simulation actually moves. Nothing
 * is prerecorded: pause the page and the run pauses with it. Runs never
 * start on their own, which doubles as the reduced-motion contract — the
 * page is fully built and static until a human presses Run or Step.
 */
export function createScenariosView(
  options: ScenariosViewOptions
): ScenariosView {
  const { world } = options;
  const runner = new ScenarioRunner(world);

  // The page shell ships a decorative placeholder and locks scrolling for
  // the fullscreen 3D canvas; the scenario catalog is a reading-first
  // document, so hide the placeholder and restore vertical scroll.
  // Horizontal overflow stays locked per the repo rule.
  document.querySelector("main")?.style.setProperty("display", "none");
  document.documentElement.style.overflowY = "auto";
  document.body.style.overflowY = "auto";
  document.documentElement.style.overflowX = "hidden";
  document.body.style.overflowX = "hidden";

  const root = document.createElement("div");
  root.style.cssText = [
    "position:relative",
    "z-index:1",
    "max-width:1080px",
    "margin:0 auto",
    "padding:16px",
    "display:flex",
    "flex-direction:column",
    "gap:14px",
  ].join(";");

  // --- Header ------------------------------------------------------------------
  const header = document.createElement("header");
  const title = document.createElement("h1");
  title.textContent = "Demonstration Scenarios";
  title.style.cssText =
    "font-size:clamp(1.5rem,4vw,2rem);line-height:1.2;margin:0";
  const tagline = document.createElement("p");
  tagline.textContent =
    "Eight hands-on demonstrations of the living city. Each one sets up a " +
    "genuine simulation state and reports what the city actually did — no " +
    "prerecorded animation anywhere.";
  tagline.style.cssText = [...MUTED_STYLE.split(";"), "max-width:60ch"].join(
    ";"
  );

  const navRow = document.createElement("nav");
  navRow.setAttribute("aria-label", "Demonstration navigation");
  navRow.style.cssText =
    "display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:8px";

  // View switching lives in the navigation switcher; a reload-based back
  // link would rebuild the seeded city and lose the running session.
  const pauseButton = document.createElement("button");
  pauseButton.type = "button";
  pauseButton.style.cssText = TOOL_BUTTON_STYLE;
  const stepButton = document.createElement("button");
  stepButton.type = "button";
  stepButton.textContent = "Step";
  stepButton.style.cssText = TOOL_BUTTON_STYLE;

  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.style.cssText = [...MUTED_STYLE.split(";"), "margin:0"].join(";");

  navRow.append(pauseButton, stepButton, status);
  header.append(title, tagline, navRow);
  root.append(header);

  // --- Scenario cards -------------------------------------------------------------
  const cardGrid = document.createElement("div");
  cardGrid.style.cssText = ["display:flex", "flex-wrap:wrap", "gap:12px"].join(
    ";"
  );
  root.append(cardGrid);

  interface CardHandle {
    readonly scenario: Scenario;
    readonly runButton: HTMLButtonElement;
  }

  const cards: CardHandle[] = SCENARIOS.map((scenario) => {
    const card = document.createElement("section");
    card.style.cssText = [
      CARD_STYLE,
      "flex:1 1 260px",
      "display:flex",
      "flex-direction:column",
      "gap:6px",
    ].join(";");
    card.setAttribute("aria-label", scenario.title);

    const heading = document.createElement("h2");
    heading.textContent = scenario.title;
    heading.style.cssText = "font-size:15px;margin:0";

    const capability = document.createElement("p");
    capability.textContent = scenario.capability;
    capability.style.cssText = MUTED_STYLE;

    const runButton = document.createElement("button");
    runButton.type = "button";
    runButton.textContent = "Run";
    runButton.style.cssText = [TOOL_BUTTON_STYLE, "align-self:flex-start"].join(
      ";"
    );
    runButton.addEventListener("click", () => startScenario(scenario));

    card.append(heading, capability, runButton);
    cardGrid.append(card);
    return { scenario, runButton };
  });

  // --- Timeline ---------------------------------------------------------------------
  const timelineSection = document.createElement("section");
  timelineSection.style.cssText = CARD_STYLE;
  timelineSection.setAttribute("aria-label", "Observation timeline");
  const timelineHeading = document.createElement("h2");
  timelineHeading.textContent = "What the city showed";
  timelineHeading.style.cssText = "font-size:15px;margin:0";
  const timelineNote = document.createElement("p");
  timelineNote.textContent =
    "One line per observation, stamped with the scenario hour. The timeline " +
    "keeps the most recent rows; a run records only what the simulation read.";
  timelineNote.style.cssText = MUTED_STYLE;
  const timelineList = document.createElement("ol");
  timelineList.style.cssText = [
    "list-style:none",
    "margin:8px 0 0",
    "padding:0",
    "max-height:340px",
    "overflow-y:auto",
    "display:flex",
    "flex-direction:column",
    "gap:4px",
    "font-size:13px",
  ].join(";");
  timelineSection.append(timelineHeading, timelineNote, timelineList);
  root.append(timelineSection);
  document.body.appendChild(root);

  // --- Simulation loop -------------------------------------------------------------------
  let clockRunning = false;
  let lastFrameMs = 0;
  let pausedAfterCompletion = false;
  let frameRequest: number | null = null;

  function frame(nowMs: number): void {
    const elapsed = Math.min((nowMs - lastFrameMs) / 1000, MAX_FRAME_SECONDS);
    lastFrameMs = nowMs;
    world.clock.update(elapsed);
    if (runner.status === "completed" && !pausedAfterCompletion) {
      // The run reported its outcome; stop feeding the clock so the timeline
      // rests on its final reading instead of idling past the budget.
      pausedAfterCompletion = true;
      setClockRunning(false);
    }
    if (clockRunning) {
      frameRequest = requestAnimationFrame(frame);
    } else {
      frameRequest = null;
    }
  }

  function setClockRunning(next: boolean): void {
    if (next === clockRunning) {
      return;
    }
    clockRunning = next;
    if (clockRunning) {
      world.clock.resume();
      lastFrameMs = performance.now();
      frameRequest = requestAnimationFrame(frame);
    } else {
      world.clock.pause();
    }
    syncTransport();
  }

  function startScenario(scenario: Scenario): void {
    runner.start(scenario);
    pausedAfterCompletion = false;
    setClockRunning(true);
    renderAll();
  }

  function syncTransport(): void {
    pauseButton.textContent = clockRunning ? "Pause" : "Resume";
    pauseButton.setAttribute("aria-pressed", String(clockRunning));
    // Stepping forward one tick belongs to a paused run; with no active run
    // there is nothing to step through.
    stepButton.disabled = runner.status !== "running";
  }

  function renderTimeline(model: ScenarioPanelModel): void {
    const wasPinnedToBottom =
      timelineList.scrollHeight -
        timelineList.scrollTop -
        timelineList.clientHeight <
      24;
    timelineList.replaceChildren();
    for (const row of model.timeline) {
      const item = document.createElement("li");
      const stamp = document.createElement("strong");
      stamp.textContent = row.hourLabel;
      item.append(stamp, document.createTextNode(` — ${row.text}`));
      timelineList.append(item);
    }
    if (wasPinnedToBottom) {
      timelineList.scrollTop = timelineList.scrollHeight;
    }
  }

  function renderAll(): void {
    const model = buildScenarioPanel(SCENARIOS, runner.snapshot());
    status.textContent = model.statusLine;
    for (const card of cards) {
      const entry = model.cards.find((entry) => entry.id === card.scenario.id);
      const isRunning = entry?.running ?? false;
      card.runButton.textContent = isRunning ? "Restart" : "Run";
      card.runButton.setAttribute("aria-pressed", String(isRunning));
    }
    syncTransport();
    renderTimeline(model);
  }

  pauseButton.addEventListener("click", () => setClockRunning(!clockRunning));
  stepButton.addEventListener("click", () => {
    // One clock tick fires the runner's handler, which steps the world
    // exactly once and records whatever the scenario observed.
    world.clock.tick();
    renderAll();
  });

  // The timeline tracks live state a few times per second.
  const refreshTimer = window.setInterval(renderAll, REFRESH_INTERVAL_MS);

  renderAll();

  return {
    start() {
      // Nothing runs on load: a run begins only when a human picks a card,
      // and under reduced motion the static, paused page is the whole
      // experience until Run or Step is pressed.
      const prefersReducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;
      if (prefersReducedMotion) {
        status.textContent =
          "Reduced motion is on — the city stays still until you press Run or Step.";
      }
    },
    destroy() {
      // Stop feeding the clock and detach the runner before removing the DOM:
      // the shared world keeps exactly one tick subscriber at any moment.
      clockRunning = false;
      if (frameRequest !== null) {
        cancelAnimationFrame(frameRequest);
        frameRequest = null;
      }
      runner.destroy();
      window.clearInterval(refreshTimer);
      root.remove();
      // Hand scrolling back to the page shell: the stylesheet default serves
      // the fullscreen layout of the other views.
      document.documentElement.style.overflowY = "";
      document.body.style.overflowY = "";
      document.documentElement.style.overflowX = "";
      document.body.style.overflowX = "";
    },
  };
}
