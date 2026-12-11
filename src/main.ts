import { parseURL } from "./persist/index.js";
import { MAX_POPULATION, MIN_POPULATION } from "./ui/persistence/index.js";
import {
  DEFAULT_SCALE_POPULATION,
  DEFAULT_SCALE_SEED,
} from "./sim/population.js";
import { createLiveWorld } from "./sim/live-world.js";
import { createLiveCityView } from "./views/live/index.js";
import { createCitizenObservatoryView } from "./views/citizen-observatory/index.js";
import { createEconomicObservatoryView } from "./views/economic-observatory/index.js";
import { createScenariosView } from "./scenarios/index.js";

// --- Scale configuration ---------------------------------------------------
// The world comes from URL parameters so observers can reproduce a city or
// probe smaller populations; defaults land on the scale target of 1,000
// inhabitants across roughly two hundred generated buildings.
const urlState = parseURL(window.location.search);

const WORLD_SEED =
  urlState.seed !== null && urlState.seed > 0
    ? urlState.seed
    : DEFAULT_SCALE_SEED;
const POPULATION =
  urlState.population !== null &&
  urlState.population >= MIN_POPULATION &&
  urlState.population <= MAX_POPULATION
    ? urlState.population
    : DEFAULT_SCALE_POPULATION;

// --- Shared simulation world -------------------------------------------------
// One assembled, running city consumed by the views; headless, so every view
// observes the same deterministic simulation.
const world = createLiveWorld({ seed: WORLD_SEED, population: POPULATION });

// --- View mounting ---------------------------------------------------------------
// One view runs per page load over the single shared world above. Live City
// is the primary experience; ?view=observatory opens the Citizen Observatory,
// the DOM-based companion for inspecting individual residents' decisions,
// relationships, history, and live positions; ?view=economic opens the
// Economic Observatory, the read-only panel for resource circulation,
// employment, business performance, and supply chains; ?view=scenarios opens
// the demonstration catalog, where each card runs a genuine scenario over
// this same world. Full view navigation with state hand-off arrives with the
// view-navigation milestone.
const viewParam = new URLSearchParams(window.location.search).get("view");

if (viewParam === "economic") {
  const economicObservatoryView = createEconomicObservatoryView({ world });
  economicObservatoryView.start();
} else if (viewParam === "observatory") {
  const observatoryView = createCitizenObservatoryView({ world });
  observatoryView.start();
} else if (viewParam === "scenarios") {
  const scenariosView = createScenariosView({ world });
  scenariosView.start();
} else {
  const liveCityView = createLiveCityView({
    world,
    seed: WORLD_SEED,
    population: POPULATION,
    urlState,
  });
  liveCityView.start();
}
