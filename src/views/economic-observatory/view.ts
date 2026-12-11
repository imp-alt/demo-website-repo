import type { LiveWorld } from "../../sim/live-world.js";
import {
  readEconomicObservatory,
  type EconomicObservatorySnapshot,
} from "./model.js";

// A backgrounded tab returns one huge elapsed gap; clamping it keeps the
// fixed-tick clock from firing a catch-up storm of full-population steps.
const MAX_FRAME_SECONDS = 0.25;

// The panels re-read the shared world a couple of times a second, matching
// the citizen observatory's refresh cadence: frequent enough to feel live,
// cheap enough to rebuild small tables without thought.
const REFRESH_INTERVAL_MS = 500;

// Simulated seconds per in-world day for the hour fed to the tick handler,
// and the hour the observatory opens at. Rush-hour traffic demand tracks it.
const OBSERVATORY_SECONDS_PER_DAY = 600;
const OBSERVATORY_START_HOUR = 8;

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

const TABLE_STYLE =
  "width:100%;border-collapse:collapse;margin-top:8px;font-size:13px";

const TH_STYLE =
  "text-align:left;font-weight:600;border-bottom:1px solid #d4d9df;padding:4px 8px 4px 0";

const TD_STYLE = "border-bottom:1px solid #eef1f4;padding:4px 8px 4px 0";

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

export interface EconomicObservatoryViewOptions {
  /** The shared assembled world this view observes. */
  readonly world: LiveWorld;
  /** True when this is the page's first mount; a remount inherits run state from the clock. */
  readonly firstMount: boolean;
}

/** A mounted Economic Observatory view; start() begins the simulation loop. */
export interface EconomicObservatoryView {
  start(): void;
  /** Stops the frame loop, unsubscribes the clock, and removes the view. */
  destroy(): void;
}

/**
 * Creates the Economic Observatory view: a reading-first DOM panel over the
 * same shared world as Live City, showing four sections — resource
 * circulation (waste loads, cleanliness, utilities), employment (who works,
 * where, and for which kind of place), business performance (staffing and
 * visit traffic per workplace), and supply chains (material nodes plus the
 * active delivery and waste shuttles). Every figure is derived read-only
 * from simulation state the shared world already holds; nothing here runs a
 * competing simulation. Builds all DOM synchronously; call start() to run
 * the simulation loop.
 */
export function createEconomicObservatoryView(
  options: EconomicObservatoryViewOptions
): EconomicObservatoryView {
  const { world, firstMount } = options;
  const scaleWorld = world.scaleWorld;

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
  title.textContent = "Economic Observatory";
  title.style.cssText =
    "font-size:clamp(1.5rem,4vw,2rem);line-height:1.2;margin:0";
  const tagline = document.createElement("p");
  tagline.textContent =
    "The city's economy at a glance: resources in motion, who works where, " +
    "how every business is doing, and the supply chains that keep goods moving.";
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
  root.append(header);
  document.body.appendChild(root);

  // --- Panel cards -----------------------------------------------------------------
  const circulationCard = makePanelCard(
    "Resource circulation",
    "Waste loads, cleanliness, and utility supply across every district."
  );
  const employmentCard = makePanelCard(
    "Employment",
    "Who works, where they live, and which kinds of places employ them."
  );
  const businessCard = makePanelCard(
    "Business performance",
    "Staffing and recent visitor traffic for every workplace in the city."
  );
  const supplyCard = makePanelCard(
    "Supply chains",
    "Production, storage, and retail nodes plus the shuttles serving them."
  );
  root.append(
    circulationCard.card,
    employmentCard.card,
    businessCard.card,
    supplyCard.card
  );

  // --- Rendering ---------------------------------------------------------------------
  function makeTable(
    card: HTMLElement,
    headers: readonly string[]
  ): HTMLTableElement {
    const table = document.createElement("table");
    table.style.cssText = TABLE_STYLE;
    const head = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const label of headers) {
      const th = document.createElement("th");
      th.textContent = label;
      th.style.cssText = TH_STYLE;
      headRow.append(th);
    }
    head.append(headRow);
    table.append(head);
    card.append(table);
    return table;
  }

  function appendRow(table: HTMLTableElement, cells: readonly string[]): void {
    const tbody = table.tBodies[0] ?? table.createTBody();
    const row = document.createElement("tr");
    for (const value of cells) {
      const td = document.createElement("td");
      td.textContent = value;
      td.style.cssText = TD_STYLE;
      row.append(td);
    }
    tbody.append(row);
  }

  function formatPercent(fraction: number): string {
    return `${Math.round(fraction * 100)}%`;
  }

  function renderCirculation(snapshot: EconomicObservatorySnapshot): void {
    const panel = circulationCard.panel;
    panel.replaceChildren();
    const summary = document.createElement("p");
    summary.style.cssText = MUTED_STYLE;
    summary.textContent = `City cleanliness ${snapshot.resourceCirculation.cityCleanliness.toFixed(
      1
    )}/100 · ${
      snapshot.resourceCirculation.buildingsWithoutSupply
    } of ${snapshot.resourceCirculation.suppliedBuildings} buildings currently without full utility supply.`;
    panel.append(summary);

    const wasteTable = makeTable(panel, [
      "District",
      "Waste held",
      "Waste capacity",
      "Cleanliness",
    ]);
    for (const row of snapshot.resourceCirculation.districts) {
      appendRow(wasteTable, [
        row.districtId.replaceAll("-", " "),
        String(row.wasteStored),
        String(row.wasteCapacity),
        row.cleanliness === null ? "—" : row.cleanliness.toFixed(1),
      ]);
    }

    const utilityList = document.createElement("ul");
    utilityList.style.cssText = LIST_STYLE;
    for (const row of snapshot.resourceCirculation.utilities) {
      const item = document.createElement("li");
      item.textContent = `${row.utilityId}: ${formatPercent(
        row.availability
      )} available (${row.available.toFixed(1)} of ${row.capacity.toFixed(
        1
      )} units/s) · consumed ${row.totalConsumed.toFixed(0)} · unmet ${row.unmetDemand.toFixed(
        0
      )}`;
      item.style.cssText = "font-size:13px;overflow-wrap:anywhere";
      utilityList.append(item);
    }
    const utilityHeading = document.createElement("h3");
    utilityHeading.textContent = "Utilities";
    utilityHeading.style.cssText = "font-size:14px;margin:10px 0 0";
    panel.append(utilityHeading, utilityList);
  }

  function renderEmployment(snapshot: EconomicObservatorySnapshot): void {
    const panel = employmentCard.panel;
    panel.replaceChildren();
    const summary = document.createElement("p");
    summary.style.cssText = MUTED_STYLE;
    summary.textContent = `${snapshot.employment.employed} of ${snapshot.employment.population} residents employed (${formatPercent(
      snapshot.employment.employmentRate
    )}) · ${snapshot.employment.unemployed} seeking work.`;
    panel.append(summary);

    const districtTable = makeTable(panel, [
      "District",
      "Residents",
      "Employed",
      "Share",
    ]);
    for (const row of snapshot.employment.districts) {
      appendRow(districtTable, [
        row.districtId.replaceAll("-", " "),
        String(row.residents),
        String(row.employed),
        row.residents > 0 ? formatPercent(row.employed / row.residents) : "—",
      ]);
    }

    const kindList = document.createElement("ul");
    kindList.style.cssText = LIST_STYLE;
    for (const row of snapshot.employment.workplaceKinds) {
      const item = document.createElement("li");
      item.textContent = `${row.kind}: ${row.workers} workers`;
      item.style.cssText = "font-size:13px;overflow-wrap:anywhere";
      kindList.append(item);
    }
    const kindHeading = document.createElement("h3");
    kindHeading.textContent = "Workers by workplace kind";
    kindHeading.style.cssText = "font-size:14px;margin:10px 0 0";
    panel.append(kindHeading, kindList);

    if (snapshot.employment.topEmployers.length > 0) {
      const employerTable = makeTable(panel, ["Top employers", "Workers"]);
      for (const row of snapshot.employment.topEmployers) {
        appendRow(employerTable, [row.label, String(row.workers)]);
      }
    }
  }

  function renderBusinesses(snapshot: EconomicObservatorySnapshot): void {
    const panel = businessCard.panel;
    panel.replaceChildren();
    const summary = document.createElement("p");
    summary.style.cssText = MUTED_STYLE;
    summary.textContent = `${
      snapshot.businessPerformance.businesses.length
    } workplaces tracked. Visits are journaled arrivals — a recent window, not lifetime totals.`;
    panel.append(summary);

    const table = makeTable(panel, [
      "Business",
      "Kind",
      "District",
      "Staffed",
      "Recent visits",
      "Utilities",
      "Waste held",
    ]);
    for (const row of snapshot.businessPerformance.businesses) {
      appendRow(table, [
        row.label,
        row.kind,
        row.districtId.replaceAll("-", " "),
        String(row.staffedWorkers),
        String(row.recentVisits),
        row.operational === null ? "—" : row.operational ? "ok" : "unmet",
        row.wasteStored === null ? "—" : String(row.wasteStored),
      ]);
    }
  }

  function renderSupplyChains(snapshot: EconomicObservatorySnapshot): void {
    const panel = supplyCard.panel;
    panel.replaceChildren();
    const nodeTable = makeTable(panel, [
      "Node",
      "Kind",
      "District",
      "Staffed",
      "Utilities",
    ]);
    for (const row of snapshot.supplyChains.nodes) {
      appendRow(nodeTable, [
        row.label,
        row.kind,
        row.districtId.replaceAll("-", " "),
        String(row.staffedWorkers),
        row.operational === null ? "—" : row.operational ? "ok" : "unmet",
      ]);
    }

    const vehicleList = document.createElement("ul");
    vehicleList.style.cssText = LIST_STYLE;
    for (const row of snapshot.supplyChains.vehicles) {
      const item = document.createElement("li");
      item.textContent = `${row.id} (${row.purpose}): ${row.state}`;
      item.style.cssText = "font-size:13px;overflow-wrap:anywhere";
      vehicleList.append(item);
    }
    const vehicleHeading = document.createElement("h3");
    vehicleHeading.textContent = "Active shuttles";
    vehicleHeading.style.cssText = "font-size:14px;margin:10px 0 0";
    panel.append(vehicleHeading, vehicleList);
  }

  function renderAll(): void {
    const snapshot = readEconomicObservatory(world);
    renderCirculation(snapshot);
    renderEmployment(snapshot);
    renderBusinesses(snapshot);
    renderSupplyChains(snapshot);
  }

  // --- Simulation loop -------------------------------------------------------------
  // The observatory drives the shared world's own clock: one registered tick
  // handler steps citizens, traffic, vehicles, and transit exactly as the
  // Citizen Observatory does, so both views observe one simulation truth.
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
    renderAll();
  });

  // The panels track live state a few times per second, reading fresh model
  // snapshots each pass.
  const refreshTimer = window.setInterval(renderAll, REFRESH_INTERVAL_MS);

  renderAll();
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

/** A titled section card with an intro note and an empty panel body. */
function makePanelCard(
  heading: string,
  intro: string
): {
  readonly card: HTMLElement;
  readonly panel: HTMLElement;
} {
  const card = document.createElement("section");
  card.style.cssText = CARD_STYLE;
  card.setAttribute("aria-label", heading);
  const title = document.createElement("h2");
  title.textContent = heading;
  title.style.cssText = "font-size:15px;margin:0";
  const note = document.createElement("p");
  note.textContent = intro;
  note.style.cssText = MUTED_STYLE;
  const panel = document.createElement("div");
  card.append(title, note, panel);
  return { card, panel };
}
