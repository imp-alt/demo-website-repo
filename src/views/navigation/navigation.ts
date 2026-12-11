import {
  DEFAULT_VIEW_ID,
  VIEW_REGISTRY,
  resolveViewEntry,
  type NavigationMountedView,
  type NavigationViewContext,
  type ViewRegistryEntry,
} from "./registry.js";

// Panel views read the world on demand instead of driving their own loop;
// once a second keeps them tracking the running city without churn.
const PANEL_REFRESH_INTERVAL_MS = 1000;

export interface ViewNavigationOptions {
  /** The one shared world every mounted view observes; never rebuilt. */
  readonly context: NavigationViewContext;
  /** Seam: the current query string. Defaults to `window.location.search`. */
  readonly search?: string;
  /** Seam: rewrite the address bar. Defaults to `history.replaceState`. */
  readonly rewriteSearch?: (search: string) => void;
  /** Seam: the registry to mount from. Defaults to {@link VIEW_REGISTRY}. */
  readonly registry?: readonly ViewRegistryEntry[];
  /** Seam: panel refresh cadence in milliseconds. */
  readonly panelRefreshIntervalMs?: number;
}

export interface ViewNavigation {
  /** The id of the currently mounted view, or null when nothing mounted. */
  readonly activeViewId: string | null;
  /**
   * Switch views: fully destroy the mounted view before constructing the
   * requested one over the identical world instance, so no two simulations
   * ever coexist and the city's state carries across the switch. An unknown
   * id falls back to the default view.
   */
  select(viewId: string): void;
  /** Destroy the mounted view and stop the panel refresh driver. */
  stop(): void;
}

/** Read the raw `?view=` value from a query string. */
export function readViewId(search: string): string | null {
  return new URLSearchParams(search).get("view");
}

/**
 * Canonical query for a view id: `view` present only for non-default views,
 * every other parameter preserved as-is. The default view leaves the address
 * bar clean, matching a first visit.
 */
export function canonicalSearch(currentSearch: string, viewId: string): string {
  const params = new URLSearchParams(currentSearch);
  if (viewId === DEFAULT_VIEW_ID) {
    params.delete("view");
  } else {
    params.set("view", viewId);
  }
  return params.toString();
}

function defaultRewriteSearch(search: string): void {
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${search === "" ? "" : `?${search}`}`
  );
}

/**
 * Boots view navigation over the single assembled world: mounts the view
 * named by `?view=` (defaulting to Live City), normalizes the address bar to
 * the mounted view, and exposes switching that tears one view down completely
 * before the next mounts over the same world reference.
 */
export function createViewNavigation(
  options: ViewNavigationOptions
): ViewNavigation {
  const registry = options.registry ?? VIEW_REGISTRY;
  const rewriteSearch = options.rewriteSearch ?? defaultRewriteSearch;
  const refreshIntervalMs =
    options.panelRefreshIntervalMs ?? PANEL_REFRESH_INTERVAL_MS;

  let currentSearch = options.search ?? window.location.search;
  let active: NavigationMountedView | null = null;
  let activeId: string | null = null;
  let refreshTimer: ReturnType<typeof setInterval> | null = null;

  function startRefreshDriver(): void {
    if (refreshTimer === null) {
      refreshTimer = setInterval(() => {
        // Caller-driven panel views re-read the live world while mounted.
        if (active !== null && typeof active.refresh === "function") {
          active.refresh();
        }
      }, refreshIntervalMs);
    }
  }

  function stopRefreshDriver(): void {
    if (refreshTimer !== null) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
  }

  function mountEntry(entry: ViewRegistryEntry): void {
    const view = entry.mount(options.context);
    active = view;
    activeId = entry.id;
    if (typeof view.refresh === "function") {
      startRefreshDriver();
    }
    view.start();
  }

  function select(viewId: string): void {
    const entry = resolveViewEntry(registry, viewId);
    if (entry === undefined || entry.id === activeId) {
      return;
    }
    // Teardown precedes construction: the outgoing view releases every timer,
    // clock subscription, and node before the incoming one touches the same
    // world, which is what keeps exactly one simulation alive at all times.
    if (active !== null) {
      active.destroy();
      active = null;
      stopRefreshDriver();
    }
    activeId = entry.id;
    currentSearch = canonicalSearch(currentSearch, entry.id);
    rewriteSearch(currentSearch);
    mountEntry(entry);
  }

  // Boot: resolve, normalize the address bar to the mounted view, mount.
  const initialEntry = resolveViewEntry(registry, readViewId(currentSearch));
  currentSearch = canonicalSearch(
    currentSearch,
    initialEntry?.id ?? DEFAULT_VIEW_ID
  );
  rewriteSearch(currentSearch);
  if (initialEntry !== undefined) {
    mountEntry(initialEntry);
  }

  return {
    get activeViewId(): string | null {
      return activeId;
    },
    select,
    stop() {
      stopRefreshDriver();
      if (active !== null) {
        active.destroy();
        active = null;
      }
      activeId = null;
    },
  };
}
