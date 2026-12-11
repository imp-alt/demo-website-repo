import { createScenariosView } from "../../scenarios/index.js";
import type { LiveWorld } from "../../sim/live-world.js";
import { createBuildingsDistrictsView } from "../buildings-districts/index.js";
import { createCitizenObservatoryView } from "../citizen-observatory/index.js";
import { createCityChronicleView } from "../city-chronicle/index.js";
import { createEconomicObservatoryView } from "../economic-observatory/index.js";
import { createLiveCityView } from "../live/index.js";
import { createMunicipalServicesView } from "../municipal-services/index.js";
import { createSimulationLaboratoryView } from "../simulation-laboratory/index.js";
import { createTransportationView } from "../transportation/index.js";
import type { ViewFactory, ViewId } from "./types.js";

// Passive observer panels never step the world and render on demand, so the
// navigation re-reads one about once a second — but only after the shared
// world has actually moved, which keeps a frozen city from piling up
// redundant samples (the chronicle appends one per refresh).
const PANEL_REFRESH_MS = 1000;

/**
 * Calls `refresh` about once a second whenever the shared clock has advanced
 * since the last pass. Returns the teardown that clears the timer.
 */
function trackWorldRefresh(world: LiveWorld, refresh: () => void): () => void {
  let lastTick = world.clock.currentTick;
  const timer = window.setInterval(() => {
    const tick = world.clock.currentTick;
    if (tick === lastTick) {
      return;
    }
    lastTick = tick;
    refresh();
  }, PANEL_REFRESH_MS);
  return () => window.clearInterval(timer);
}

/** Every view factory over the one shared world, keyed by its ?view= id. */
export function createViewFactories(): Readonly<Record<ViewId, ViewFactory>> {
  return {
    live: ({ world, seed, population, firstMount }) => {
      const view = createLiveCityView({
        world,
        seed,
        population,
        firstMount,
      });
      return {
        start: () => view.start(),
        destroy: () => view.destroy(),
      };
    },
    observatory: ({ world, firstMount }) => {
      const view = createCitizenObservatoryView({ world, firstMount });
      return {
        start: () => view.start(),
        destroy: () => view.destroy(),
      };
    },
    economic: ({ world, firstMount }) => {
      const view = createEconomicObservatoryView({ world, firstMount });
      return {
        start: () => view.start(),
        destroy: () => view.destroy(),
      };
    },
    scenarios: ({ world }) => {
      const view = createScenariosView({ world });
      return {
        start: () => view.start(),
        destroy: () => view.destroy(),
      };
    },
    "buildings-districts": ({ world }) => {
      const view = createBuildingsDistrictsView({ world });
      const stopTracking = trackWorldRefresh(world, () => view.refresh());
      return {
        start: () => view.start(),
        destroy: () => {
          stopTracking();
          view.destroy();
        },
      };
    },
    "municipal-services": ({ world }) => {
      const view = createMunicipalServicesView({ world });
      const stopTracking = trackWorldRefresh(world, () => view.refresh());
      return {
        start: () => view.start(),
        destroy: () => {
          stopTracking();
          view.destroy();
        },
      };
    },
    transportation: ({ world }) => {
      const view = createTransportationView({ world });
      const stopTracking = trackWorldRefresh(world, () => view.refresh());
      return {
        start: () => view.start(),
        destroy: () => {
          stopTracking();
          view.destroy();
        },
      };
    },
    "city-chronicle": ({ world }) => {
      const view = createCityChronicleView({ world });
      const stopTracking = trackWorldRefresh(world, () => view.refresh());
      return {
        start: () => view.start(),
        destroy: () => {
          stopTracking();
          view.destroy();
        },
      };
    },
    "simulation-laboratory": ({ world }) => {
      // The laboratory drives and re-renders through its own frame loop while
      // an experiment runs, so it needs no caller-driven refresh.
      const view = createSimulationLaboratoryView({ world });
      return {
        start: () => view.start(),
        destroy: () => view.destroy(),
      };
    },
  };
}
