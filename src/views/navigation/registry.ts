import type { LiveWorld } from "../../sim/live-world.js";
import type { URLState } from "../../persist/index.js";
import { createLiveCityView } from "../live/index.js";
import { createCitizenObservatoryView } from "../citizen-observatory/index.js";
import { createBuildingsDistrictsView } from "../buildings-districts/index.js";
import { createTransportationView } from "../transportation/index.js";
import { createEconomicObservatoryView } from "../economic-observatory/index.js";
import { createMunicipalServicesView } from "../municipal-services/index.js";
import { createCityChronicleView } from "../city-chronicle/index.js";
import { createSimulationLaboratoryView } from "../simulation-laboratory/index.js";
import { createScenariosView } from "../../scenarios/index.js";

/** Everything a view factory needs, over the one shared assembled world. */
export interface NavigationViewContext {
  readonly world: LiveWorld;
  /** Seed the world was generated from; part of every shareable link. */
  readonly seed: number;
  /** Resident count of the world; part of every shareable link. */
  readonly population: number;
  /** Parsed URL parameters restoring speed, pause, and camera pose. */
  readonly urlState: URLState;
}

/**
 * A view mounted by navigation. start() begins its loop; destroy() releases
 * every timer, subscription, and DOM node it owns — after destroy(), nothing
 * this view did still touches the shared world. Panel views that read on
 * demand also expose refresh(), which the controller calls while mounted.
 */
export interface NavigationMountedView {
  start(): void;
  destroy(): void;
  refresh?(): void;
}

/** One `?view=` id: what the switcher shows and how the view is built. */
export interface ViewRegistryEntry {
  readonly id: string;
  readonly label: string;
  mount(context: NavigationViewContext): NavigationMountedView;
}

/** The view mounted when `?view=` is missing or names an unknown id. */
export const DEFAULT_VIEW_ID = "live";

/** Every shipped view, all built over the single shared LiveWorld. */
export const VIEW_REGISTRY: readonly ViewRegistryEntry[] = [
  {
    id: "live",
    label: "Live City",
    mount: ({ world, seed, population, urlState }) =>
      createLiveCityView({ world, seed, population, urlState }),
  },
  {
    id: "observatory",
    label: "Citizen Observatory",
    mount: ({ world }) => createCitizenObservatoryView({ world }),
  },
  {
    id: "buildings-districts",
    label: "Buildings & Districts",
    mount: ({ world }) => createBuildingsDistrictsView({ world }),
  },
  {
    id: "transportation",
    label: "Transportation",
    mount: ({ world }) => createTransportationView({ world }),
  },
  {
    id: "economic",
    label: "Economic Observatory",
    mount: ({ world }) => createEconomicObservatoryView({ world }),
  },
  {
    id: "municipal-services",
    label: "Municipal Services",
    mount: ({ world }) => createMunicipalServicesView({ world }),
  },
  {
    id: "city-chronicle",
    label: "City Chronicle",
    mount: ({ world }) => createCityChronicleView({ world }),
  },
  {
    id: "simulation-laboratory",
    label: "Simulation Laboratory",
    mount: ({ world }) => createSimulationLaboratoryView({ world }),
  },
  {
    id: "scenarios",
    label: "Scenarios",
    mount: ({ world }) => createScenariosView({ world }),
  },
];

/**
 * Resolve a `?view=` value to a registry entry. Unknown or missing ids fall
 * back to the default view; only a registry without one yields undefined.
 */
export function resolveViewEntry(
  registry: readonly ViewRegistryEntry[],
  viewId: string | null
): ViewRegistryEntry | undefined {
  return (
    registry.find((entry) => entry.id === viewId) ??
    registry.find((entry) => entry.id === DEFAULT_VIEW_ID)
  );
}
