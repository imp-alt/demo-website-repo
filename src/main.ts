import { parseURL } from "./persist/index.js";
import { MAX_POPULATION, MIN_POPULATION } from "./ui/persistence/index.js";
import {
  DEFAULT_SCALE_POPULATION,
  DEFAULT_SCALE_SEED,
} from "./sim/population.js";
import { createLiveWorld } from "./sim/live-world.js";
import { createViewNavigation } from "./views/navigation/index.js";
import { createViewFactories } from "./views/navigation/registry.js";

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
// One assembled, running city consumed by every view; headless, so each view
// observes the same deterministic simulation.
const world = createLiveWorld({ seed: WORLD_SEED, population: POPULATION });

// --- View navigation ---------------------------------------------------------
// Exactly one view runs over the single world above. The navigation module
// mounts whichever ?view= id names — Live City by default — renders the
// persistent switcher, and tears the outgoing view down before building the
// next over this identical world instance, so switching views never rebuilds
// or loses the running city. Unknown ids fall back to Live City.
createViewNavigation({
  context: { world, seed: WORLD_SEED, population: POPULATION },
  factories: createViewFactories(),
}).start();
