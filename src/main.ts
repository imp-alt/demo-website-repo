import { parseURL } from "./persist/index.js";
import { MAX_POPULATION, MIN_POPULATION } from "./ui/persistence/index.js";
import {
  DEFAULT_SCALE_POPULATION,
  DEFAULT_SCALE_SEED,
} from "./sim/population.js";
import { createLiveWorld } from "./sim/live-world.js";
import {
  DEFAULT_VIEW_ID,
  VIEW_REGISTRY,
  createViewNavigation,
  createViewSwitcher,
} from "./views/navigation/index.js";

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

// --- View navigation ---------------------------------------------------------------
// One persistent switcher and exactly one mounted view over the single shared
// world above: switching fully destroys the outgoing view before constructing
// the next over the identical world instance, so simulation state survives
// every switch and no two simulations ever coexist. `?view=` names the mounted
// view; a missing or unknown id falls back to Live City.
const navigation = createViewNavigation({
  context: { world, seed: WORLD_SEED, population: POPULATION, urlState },
});

const switcher = createViewSwitcher({
  registry: VIEW_REGISTRY,
  onSelect: (viewId) => {
    navigation.select(viewId);
    switcher.setActive(navigation.activeViewId ?? viewId);
  },
});
switcher.setActive(navigation.activeViewId ?? DEFAULT_VIEW_ID);
