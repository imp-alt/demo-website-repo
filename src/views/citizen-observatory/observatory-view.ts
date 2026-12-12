import type { LiveWorld } from "../../sim/live-world.js";
import {
  createObservation,
  type CitizenObservation,
  type NeedView,
} from "./observation.js";

// A backgrounded tab returns one huge elapsed gap; clamping it keeps the
// fixed-tick clock from firing a catch-up storm of full-population steps.
const MAX_FRAME_SECONDS = 0.25;

// Detail panels read live state a couple of times a second, matching the
// inspection panel's refresh cadence: frequent enough to feel live, cheap
// enough to rebuild small lists without thought.
const REFRESH_INTERVAL_MS = 500;

// The roster holds every resident, but only this many rows render at once;
// beyond the bound the note asks for a narrower search instead of dumping
// a thousand buttons into the DOM.
const ROSTER_ROW_LIMIT = 60;

// Simulated seconds per in-world day for the hour fed to the tick handler,
// and the hour the observatory opens at. Rush-hour traffic demand tracks it.
const OBSERVATORY_SECONDS_PER_DAY = 600;
const OBSERVATORY_START_HOUR = 8;

// The minimap canvas is drawn at a fixed logical resolution and scaled by
// CSS, so window resizes never need a redraw path.
const MAP_CANVAS_SIZE = 560;

const CARD_STYLE = [
  "background:#ffffff",
  "border:1px solid #d4d9df",
  "border-radius:10px",
  "padding:12px 14px",
  "min-width:0",
].join(";");

const MUTED_STYLE = "color:#57606a;font-size:13px;margin:4px 0 0";

const LIST_STYLE =
  "list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:4px";

const ROW_BUTTON_STYLE = [
  "display:block",
  "width:100%",
  "text-align:left",
  "font:inherit",
  "font-size:13px",
  "color:inherit",
  "background:#f6f8fa",
  "border:1px solid #d4d9df",
  "border-radius:6px",
  "padding:4px 8px",
  "cursor:pointer",
].join(";");

// The status subline under each roster name: top unmet need plus current
// activity, refreshed in place so the list never flickers or loses focus.
const ROSTER_STATUS_STYLE =
  "display:block;font-size:11px;color:#57606a;overflow-wrap:anywhere;margin-top:1px";

const NEED_ROW_LABEL_STYLE = "flex:0 0 56px;color:#57606a";
const NEED_ROW_VALUE_STYLE = "flex:0 0 34px;text-align:right;color:#57606a";
const NEED_TRACK_STYLE =
  "flex:1 1 auto;height:6px;border-radius:3px;background:#eaeef2;overflow:hidden";
const NEED_FILL_COLOR = "#0969da";

const SELECTED_STYLE = "background:#ddf4ff;border-color:#0969da";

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

export interface CitizenObservatoryViewOptions {
  /** The shared assembled world this view observes. */
  readonly world: LiveWorld;
  /** True when this is the page's first mount; a remount inherits run state from the clock. */
  readonly firstMount: boolean;
}

/** A mounted Citizen Observatory view; start() begins the simulation loop. */
export interface CitizenObservatoryView {
  start(): void;
  /** Stops the frame loop, unsubscribes the clock, and removes the view. */
  destroy(): void;
}

/**
 * Creates the Citizen Observatory view: a DOM-based companion to the 3D
 * Live City over the same shared world. Pick any resident from the searchable
 * roster and follow their life live — current intent and position on the
 * minimap, the decisions behind where they walk, the bonds formed with other
 * residents, and a timeline of departures and arrivals. Builds all DOM
 * synchronously; call start() to run the simulation loop.
 */
export function createCitizenObservatoryView(
  options: CitizenObservatoryViewOptions
): CitizenObservatoryView {
  const { world, firstMount } = options;
  const scaleWorld = world.scaleWorld;
  const observation = createObservation(scaleWorld, world.populationSim);

  // The page shell ships a decorative placeholder and locks scrolling for
  // the fullscreen 3D canvas; the observatory is a reading-first document,
  // so hide the placeholder and restore vertical scroll. Horizontal overflow
  // stays locked per the repo rule.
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
  title.textContent = "Citizen Observatory";
  title.style.cssText =
    "font-size:clamp(1.5rem,4vw,2rem);line-height:1.2;margin:0";
  const tagline = document.createElement("p");
  tagline.textContent =
    "Every resident up close: choose anyone from the roster and watch their " +
    "decisions, relationships, and history unfold live in the shared city.";
  tagline.style.cssText = [...MUTED_STYLE.split(";"), "max-width:60ch"].join(
    ";"
  );

  const navRow = document.createElement("nav");
  navRow.setAttribute("aria-label", "Observatory navigation");
  navRow.style.cssText =
    "display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:8px";

  // View switching lives in the navigation switcher; a reload-based back
  // link would rebuild the seeded city and lose the running session.
  const runButton = document.createElement("button");
  runButton.type = "button";
  runButton.style.cssText = TOOL_BUTTON_STYLE;
  const stepButton = document.createElement("button");
  stepButton.type = "button";
  stepButton.textContent = "Step";
  stepButton.style.cssText = TOOL_BUTTON_STYLE;

  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.style.cssText = [...MUTED_STYLE.split(";"), "margin:0"].join(";");

  navRow.append(runButton, stepButton, status);
  header.append(title, tagline, navRow);

  // --- Layout ------------------------------------------------------------------
  const layout = document.createElement("div");
  layout.style.cssText =
    "display:flex;flex-wrap:wrap;gap:14px;align-items:flex-start";

  const rosterCard = document.createElement("section");
  rosterCard.style.cssText = [...CARD_STYLE.split(";"), "flex:0 1 260px"].join(
    ";"
  );
  rosterCard.setAttribute("aria-label", "Citizen roster");
  const rosterHeading = document.createElement("h2");
  rosterHeading.textContent = "Residents";
  rosterHeading.style.cssText = "font-size:15px;margin:0";
  const searchLabel = document.createElement("label");
  searchLabel.textContent = "Search by name or id";
  searchLabel.setAttribute("for", "observatory-search");
  searchLabel.style.cssText = "display:block;font-size:13px;margin-top:8px";
  const searchInput = document.createElement("input");
  searchInput.id = "observatory-search";
  searchInput.type = "search";
  searchInput.style.cssText =
    "font:inherit;font-size:13px;width:100%;padding:4px 8px;border:1px solid #d4d9df;border-radius:6px;margin-top:4px";
  const rosterList = document.createElement("ul");
  rosterList.style.cssText = [...LIST_STYLE.split(";"), "margin-top:8px"].join(
    ";"
  );
  const rosterNote = document.createElement("p");
  rosterNote.style.cssText = MUTED_STYLE;
  rosterCard.append(
    rosterHeading,
    searchLabel,
    searchInput,
    rosterList,
    rosterNote
  );

  const detail = document.createElement("div");
  detail.style.cssText =
    "flex:1 1 320px;min-width:0;display:flex;flex-direction:column;gap:14px";

  layout.append(rosterCard, detail);
  root.append(header, layout);
  document.body.appendChild(root);

  // --- Dossier, minimap, and feed cards -----------------------------------------
  const dossierCard = document.createElement("section");
  dossierCard.style.cssText = CARD_STYLE;
  dossierCard.setAttribute("aria-label", "Selected citizen");
  const dossierTitle = document.createElement("h2");
  dossierTitle.style.cssText = "font-size:15px;margin:0";
  const dossierBody = document.createElement("dl");
  dossierBody.style.cssText =
    "display:grid;grid-template-columns:auto 1fr;gap:2px 12px;margin:8px 0 0;font-size:13px";

  // Live need bars under the identity rows: every tracked need, filled to
  // its urgency, so accumulation reads at a glance instead of as raw numbers.
  const needsWrap = document.createElement("div");
  needsWrap.style.cssText = "margin-top:10px;display:none";
  const needsHeading = document.createElement("h3");
  needsHeading.textContent = "Needs";
  needsHeading.style.cssText =
    "font-size:11px;margin:0 0 4px;text-transform:uppercase;letter-spacing:0.06em;color:#57606a";
  const needsList = document.createElement("div");
  needsList.style.cssText = "display:flex;flex-direction:column;gap:3px";
  needsWrap.append(needsHeading, needsList);
  dossierCard.append(dossierTitle, dossierBody, needsWrap);

  const mapCard = document.createElement("section");
  mapCard.style.cssText = CARD_STYLE;
  mapCard.setAttribute("aria-label", "Live tracking map");
  const mapHeading = document.createElement("h2");
  mapHeading.textContent = "Live tracking";
  mapHeading.style.cssText = "font-size:15px;margin:0";
  const mapCanvas = document.createElement("canvas");
  mapCanvas.width = MAP_CANVAS_SIZE;
  mapCanvas.height = MAP_CANVAS_SIZE;
  // Decorative duplicate of facts stated in text elsewhere (dossier position,
  // decision destinations); screen readers get those, not the drawing.
  mapCanvas.setAttribute("aria-hidden", "true");
  mapCanvas.style.cssText =
    "display:block;width:100%;max-width:560px;height:auto;margin-top:8px;border-radius:6px;background:#eef1f4";
  const mapNote = document.createElement("p");
  mapNote.style.cssText = MUTED_STYLE;
  mapCard.append(mapHeading, mapCanvas, mapNote);

  const decisionsCard = makeFeedCard(
    "Recent decisions",
    "No decisions recorded yet — the residents are still settling in."
  );
  const bondsCard = makeFeedCard(
    "Relationships",
    "No bonds observed yet — residents meet when their errands share a destination."
  );
  const timelineCard = makeFeedCard(
    "Activity history",
    "No activity recorded yet — journeys appear here as residents set out and arrive."
  );

  detail.append(
    dossierCard,
    mapCard,
    decisionsCard.card,
    bondsCard.card,
    timelineCard.card
  );

  // --- Selection and rendering ----------------------------------------------------
  let selectedId: string | null = null;

  const roster = observation.roster();
  const rosterButtons = new Map<string, HTMLButtonElement>();
  /** Per-row status element, updated in place on the refresh cadence. */
  const rosterStatuses = new Map<string, HTMLElement>();

  function statusText(topNeedLabel: string, activityLabel: string): string {
    return `${topNeedLabel} · ${activityLabel}`;
  }

  function renderRoster(): void {
    const query = searchInput.value.trim().toLowerCase();
    const matches = roster.filter(
      (entry) =>
        query === "" ||
        entry.name.toLowerCase().includes(query) ||
        entry.id.toLowerCase().includes(query)
    );

    rosterList.replaceChildren();
    rosterButtons.clear();
    rosterStatuses.clear();
    for (const entry of matches.slice(0, ROSTER_ROW_LIMIT)) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.style.cssText = ROW_BUTTON_STYLE;
      const nameEl = document.createElement("span");
      nameEl.textContent = entry.name;
      const statusEl = document.createElement("span");
      statusEl.style.cssText = ROSTER_STATUS_STYLE;
      statusEl.textContent = statusText(
        entry.topNeedLabel,
        entry.activityLabel
      );
      button.append(nameEl, statusEl);
      button.addEventListener("click", () => selectCitizen(entry.id));
      item.append(button);
      rosterList.append(item);
      rosterButtons.set(entry.id, button);
      rosterStatuses.set(entry.id, statusEl);
    }
    applyRosterSelection();

    if (matches.length === 0) {
      rosterNote.textContent =
        query === ""
          ? "No residents in this world."
          : `No residents match "${searchInput.value.trim()}".`;
    } else if (matches.length > ROSTER_ROW_LIMIT) {
      rosterNote.textContent = `Showing ${ROSTER_ROW_LIMIT} of ${matches.length} matching residents — refine the search to see more.`;
    } else {
      rosterNote.textContent = `${matches.length} of ${roster.length} residents shown.`;
    }
  }

  /** Refreshes each visible row's status text in place — no rebuild, no flicker. */
  function updateRosterStatuses(): void {
    if (rosterStatuses.size === 0) {
      return;
    }
    const latest = new Map(
      observation.roster().map((entry) => [entry.id, entry])
    );
    for (const [id, statusEl] of rosterStatuses) {
      const entry = latest.get(id);
      if (entry !== undefined) {
        statusEl.textContent = statusText(
          entry.topNeedLabel,
          entry.activityLabel
        );
      }
    }
  }

  function applyRosterSelection(): void {
    for (const [id, button] of rosterButtons) {
      const selected = id === selectedId;
      button.style.cssText = selected
        ? [...ROW_BUTTON_STYLE.split(";"), SELECTED_STYLE].join(";")
        : ROW_BUTTON_STYLE;
      if (selected) {
        button.setAttribute("aria-current", "true");
      } else {
        button.removeAttribute("aria-current");
      }
    }
  }

  function selectCitizen(id: string): void {
    selectedId = id;
    applyRosterSelection();
    renderDetails();
  }

  function addRow(list: HTMLElement, term: string, value: string): void {
    const dt = document.createElement("dt");
    dt.textContent = term;
    dt.style.cssText = "font-weight:600";
    const dd = document.createElement("dd");
    dd.textContent = value;
    dd.style.cssText = "margin:0;overflow-wrap:anywhere";
    list.append(dt, dd);
  }

  function makeListItem(text: string): HTMLLIElement {
    const item = document.createElement("li");
    item.textContent = text;
    item.style.cssText = "font-size:13px;overflow-wrap:anywhere";
    return item;
  }

  /** Renders one bar row per need: label, fill track, and percent value. */
  function renderNeeds(needs: readonly NeedView[]): void {
    needsList.replaceChildren();
    for (const need of needs) {
      const row = document.createElement("div");
      row.style.cssText =
        "display:flex;align-items:center;gap:8px;font-size:12px";
      const label = document.createElement("span");
      label.textContent = need.label;
      label.style.cssText = NEED_ROW_LABEL_STYLE;
      const percent = Math.round(Math.max(0, Math.min(1, need.value)) * 100);
      const track = document.createElement("div");
      // Decorative duplicate of the percent text beside it: screen readers
      // and quick scans both get the number, the bar just makes it legible.
      track.setAttribute("aria-hidden", "true");
      track.style.cssText = NEED_TRACK_STYLE;
      const fill = document.createElement("div");
      fill.style.cssText = `height:100%;width:${String(percent)}%;border-radius:3px;background:${NEED_FILL_COLOR}`;
      track.append(fill);
      const value = document.createElement("span");
      value.textContent = `${String(percent)}%`;
      value.style.cssText = NEED_ROW_VALUE_STYLE;
      row.append(label, track, value);
      needsList.append(row);
    }
  }

  function renderDossier(observationForCitizen: CitizenObservation): void {
    const { dossier } = observationForCitizen;
    dossierTitle.textContent = dossier.name;
    dossierBody.replaceChildren();
    addRow(dossierBody, "Id", dossier.id);
    addRow(dossierBody, "Status", dossier.intentLabel);
    addRow(
      dossierBody,
      "Position",
      `x ${dossier.position.x.toFixed(1)}, z ${dossier.position.z.toFixed(1)}`
    );
    addRow(dossierBody, "Money", dossier.moneyLabel);
    addRow(dossierBody, "Home", dossier.homeLabel ?? "Unknown");
    addRow(dossierBody, "Workplace", dossier.workLabel ?? "Unemployed");
    addRow(dossierBody, "Why", dossier.reason);
    renderNeeds(dossier.needs);
    needsWrap.style.display = "block";
  }

  function renderDecisionFeed(obs: CitizenObservation): void {
    decisionsCard.list.replaceChildren();
    if (obs.decisions.length === 0) {
      decisionsCard.list.append(makeListItem(decisionsCard.emptyNote));
      return;
    }
    for (const entry of obs.decisions) {
      decisionsCard.list.append(
        makeListItem(
          `${entry.reason} — ${entry.destinationLabel} (tick ${entry.tick}, ${entry.time.toFixed(1)}s)`
        )
      );
    }
  }

  function renderBonds(obs: CitizenObservation): void {
    bondsCard.list.replaceChildren();
    if (obs.bonds.length === 0) {
      bondsCard.list.append(makeListItem(bondsCard.emptyNote));
      return;
    }
    for (const bond of obs.bonds) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.style.cssText = ROW_BUTTON_STYLE;
      button.textContent = `${bond.otherName} — ${bond.type} · ${Math.round(bond.strength * 100)}%`;
      button.addEventListener("click", () => selectCitizen(bond.otherId));
      item.append(button);
      bondsCard.list.append(item);
    }
  }

  function renderTimeline(obs: CitizenObservation): void {
    timelineCard.list.replaceChildren();
    if (obs.timeline.length === 0) {
      timelineCard.list.append(makeListItem(timelineCard.emptyNote));
      return;
    }
    for (const entry of obs.timeline) {
      timelineCard.list.append(
        makeListItem(`${entry.label} — ${entry.time.toFixed(1)}s`)
      );
    }
  }

  function renderMap(): void {
    const ctx = mapCanvas.getContext("2d");
    if (ctx === null) {
      return;
    }
    // Scale the built extent (plus a margin) onto the canvas square, so the
    // whole city stays visible regardless of where its coordinates sit.
    const padding = 24;
    const spanX = maxX - minX + padding * 2;
    const spanZ = maxZ - minZ + padding * 2;
    const toX = (x: number) => ((x - minX + padding) / spanX) * MAP_CANVAS_SIZE;
    const toY = (z: number) => ((z - minZ + padding) / spanZ) * MAP_CANVAS_SIZE;

    ctx.clearRect(0, 0, MAP_CANVAS_SIZE, MAP_CANVAS_SIZE);

    // Buildings first, so the crowd reads on top of the skyline footprint.
    ctx.fillStyle = "#b6bec8";
    for (const building of scaleWorld.buildings) {
      ctx.fillRect(
        toX(building.position.x) - 2,
        toY(building.position.z) - 2,
        4,
        4
      );
    }

    const selected =
      selectedId !== null ? observation.observeCitizen(selectedId) : null;
    const selectedCitizen =
      selectedId !== null
        ? scaleWorld.citizens.find((citizen) => citizen.id === selectedId)
        : undefined;

    // One dot per resident; the selected one stands out with a halo.
    for (const citizen of scaleWorld.citizens) {
      const isSelected = citizen.id === selectedId;
      ctx.fillStyle = isSelected ? "#0969da" : "#454c56";
      const radius = isSelected ? 5 : 2;
      ctx.beginPath();
      ctx.arc(
        toX(citizen.position.x),
        toY(citizen.position.z),
        radius,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    // Mark the selected citizen's journey destination while they walk.
    if (selectedCitizen !== undefined && selected !== null) {
      const intent = world.populationSim.intentOf(selectedCitizen.id);
      if (
        intent !== null &&
        intent.state === "walking" &&
        intent.destinationBuildingId !== null
      ) {
        const target = scaleWorld.buildings.find(
          (building) => building.id === intent.destinationBuildingId
        );
        if (target !== undefined) {
          ctx.strokeStyle = "#0969da";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(
            toX(target.position.x),
            toY(target.position.z),
            8,
            0,
            Math.PI * 2
          );
          ctx.stroke();
        }
      }
    }

    mapNote.textContent =
      selectedCitizen === undefined
        ? "Select a resident to track them on the map."
        : `Blue dot: ${selectedCitizen.name}. Grey dots: the other ${scaleWorld.citizens.length - 1} residents.`;
  }

  function renderDetails(): void {
    if (selectedId === null) {
      dossierTitle.textContent = "No citizen selected";
      dossierBody.replaceChildren();
      needsWrap.style.display = "none";
      renderMap();
      return;
    }
    const observed = observation.observeCitizen(selectedId);
    if (observed === null) {
      // The selection went stale (never expected over a live world); fall
      // back to the first resident instead of rendering an empty dossier.
      if (roster.length > 0 && roster[0] !== undefined) {
        selectCitizen(roster[0].id);
      }
      return;
    }
    renderDossier(observed);
    renderDecisionFeed(observed);
    renderBonds(observed);
    renderTimeline(observed);
    renderMap();
  }

  // --- Simulation loop -------------------------------------------------------------
  // The observatory drives the shared world's own clock: one registered tick
  // handler steps citizens, traffic, vehicles, and transit exactly as the
  // Live City view does, so both views observe one simulation truth.
  // The adaptive distance bands gate simulation cadence around this focus
  // point, so it must sit inside the city: derived from the built layout's
  // bounding box rather than assumed from the map dimensions.
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const building of scaleWorld.buildings) {
    minX = Math.min(minX, building.position.x);
    maxX = Math.max(maxX, building.position.x);
    minZ = Math.min(minZ, building.position.z);
    maxZ = Math.max(maxZ, building.position.z);
  }
  const bandCenter = {
    x: (minX + maxX) / 2,
    y: 0,
    z: (minZ + maxZ) / 2,
  };

  function hourOfDay(): number {
    const elapsedSeconds = world.clock.currentTick * world.tickSeconds;
    return (
      (OBSERVATORY_START_HOUR +
        (elapsedSeconds / OBSERVATORY_SECONDS_PER_DAY) * 24) %
      24
    );
  }

  const unsubscribeTick = world.clock.onTick((tick) => {
    world.stepTick(tick, hourOfDay(), bandCenter);
  });

  // Run state comes from the shared clock, so a session paused in one view
  // opens paused here too; the clock carries the truth across switches.
  let running = world.clock.state === "running";
  let lastFrameMs = 0;
  let frameRequest: number | null = null;

  function frame(nowMs: number): void {
    const elapsed = Math.min((nowMs - lastFrameMs) / 1000, MAX_FRAME_SECONDS);
    lastFrameMs = nowMs;
    world.clock.update(elapsed);
    if (running) {
      frameRequest = requestAnimationFrame(frame);
    } else {
      frameRequest = null;
    }
  }

  function syncRunControls(): void {
    runButton.textContent = running ? "Pause" : "Run";
    runButton.setAttribute("aria-pressed", String(running));
    // Stepping forward one tick is a paused-state operation: while running,
    // the clock supplies ticks on its own.
    stepButton.disabled = running;
    status.textContent = running ? "Simulation running." : "Simulation paused.";
  }

  function setRunning(next: boolean): void {
    if (next === running) {
      return;
    }
    running = next;
    if (running) {
      world.clock.resume();
      lastFrameMs = performance.now();
      frameRequest = requestAnimationFrame(frame);
    } else {
      world.clock.pause();
    }
    syncRunControls();
  }

  runButton.addEventListener("click", () => setRunning(!running));
  stepButton.addEventListener("click", () => {
    world.clock.tick();
    renderDetails();
  });

  searchInput.addEventListener("input", renderRoster);

  // Detail panels track live state a few times per second; the bond policy
  // pass runs on the same cadence, so encounters are noted as journeys land.
  // Roster status lines ride the same timer, refreshed in place.
  const refreshTimer = window.setInterval(() => {
    observation.scanCoDestinations();
    updateRosterStatuses();
    renderDetails();
  }, REFRESH_INTERVAL_MS);

  renderRoster();
  if (roster.length > 0) {
    selectCitizen(roster[0].id);
  }
  syncRunControls();

  return {
    start() {
      // Reduced motion gets the static equivalent: the page renders fully
      // built and paused, and Run/Step remain available as explicit opt-ins.
      const prefersReducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;
      if (prefersReducedMotion) {
        setRunning(false);
        status.textContent =
          "Reduced motion is on — the city starts paused. Press Run or Step to advance it.";
        return;
      }
      if (firstMount) {
        // This is the page's entry view over an undriven clock: the city
        // starts running as it always has.
        setRunning(true);
        return;
      }
      // An in-app switch inherits the run state the shared clock carries
      // rather than forcing a resume the user never asked for.
      syncRunControls();
      if (running) {
        lastFrameMs = performance.now();
        frameRequest = requestAnimationFrame(frame);
      }
    },
    destroy() {
      running = false;
      // Cancel any scheduled frame first: it would otherwise feed one more
      // update into a clock this view has already unsubscribed from.
      if (frameRequest !== null) {
        cancelAnimationFrame(frameRequest);
        frameRequest = null;
      }
      unsubscribeTick();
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

/** A titled card with one list and its honest empty-state note. */
function makeFeedCard(
  heading: string,
  emptyNote: string
): {
  readonly card: HTMLElement;
  readonly list: HTMLUListElement;
  readonly emptyNote: string;
} {
  const card = document.createElement("section");
  card.style.cssText = CARD_STYLE;
  card.setAttribute("aria-label", heading);
  const title = document.createElement("h2");
  title.textContent = heading;
  title.style.cssText = "font-size:15px;margin:0";
  const list = document.createElement("ul");
  list.style.cssText = LIST_STYLE;
  card.append(title, list);
  return { card, list, emptyNote };
}
