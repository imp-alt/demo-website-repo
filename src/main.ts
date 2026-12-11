import { parseURL } from "./persist/index.js";
import { MAX_POPULATION, MIN_POPULATION } from "./ui/persistence/index.js";
import {
  DEFAULT_SCALE_POPULATION,
  DEFAULT_SCALE_SEED,
} from "./sim/population.js";
import { createLiveWorld } from "./sim/live-world.js";
import { createLiveCityView } from "./views/live/index.js";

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

// --- Live City view ------------------------------------------------------------
// The primary experience: the interactive 3D world with real-time navigation
// and observation. Other views are excluded from this entry.
const liveCityView = createLiveCityView({
  world,
  seed: WORLD_SEED,
  population: POPULATION,
  urlState,
});
liveCityView.start();
