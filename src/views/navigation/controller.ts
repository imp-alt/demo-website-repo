import { createViewSwitcher, type ViewSwitcher } from "./switcher.js";
import {
  DEFAULT_VIEW_ID,
  isViewId,
  type MountedView,
  type ViewFactory,
  type ViewId,
  type WorldOrigin,
} from "./types.js";

/**
 * Rewrites the query string for a view switch: `view` becomes `id`, or is
 * dropped entirely for the default view. Every other parameter survives, so
 * seed, population, pause, speed, camera pose, and perf flags stay intact.
 */
export function applyViewParam(search: string, id: ViewId): string {
  const params = new URLSearchParams(search);
  params.delete("view");
  if (id !== DEFAULT_VIEW_ID) {
    params.set("view", id);
  }
  return params.toString();
}

/** Resolves a query string to a known view; unknown ids fall back to live. */
export function resolveViewId(search: string): ViewId {
  const requested = new URLSearchParams(search).get("view");
  return requested !== null && isViewId(requested)
    ? requested
    : DEFAULT_VIEW_ID;
}

export interface ViewNavigationOptions {
  /** The one shared world plus its origin, handed to every view factory. */
  readonly context: WorldOrigin;
  /** View builders keyed by id; injected in tests, real in the app. */
  readonly factories: Readonly<Record<ViewId, ViewFactory>>;
  /** Seam: the current query string without its leading "?". */
  readonly search?: () => string;
  /** Seam: rewrite the address bar without adding a history entry. */
  readonly replaceSearch?: (search: string) => void;
  /** False skips the switcher DOM; behaviour tests run without a document. */
  readonly renderSwitcher?: boolean;
}

/** Live navigation over the single assembled world. */
export interface ViewNavigation {
  /** Mounts the view the URL names (Live City by default) and shows the switcher. */
  start(): void;
  /** Tears the mounted view down and builds the named one over the same world. */
  switchTo(requestedViewId: string): void;
  /** Id of the currently mounted view. */
  currentViewId(): ViewId;
}

function readLocationSearch(): string {
  return window.location.search.replace(/^\?/, "");
}

function replaceLocationSearch(search: string): void {
  history.replaceState(
    null,
    "",
    `${window.location.pathname}${search === "" ? "" : `?${search}`}`
  );
}

/**
 * Wires the view registry into one mounted view at a time: switching destroys
 * the outgoing view before constructing the next over the identical world
 * instance, so simulation state survives every switch and no two views ever
 * step the shared simulation. The address bar follows the mounted view.
 */
export function createViewNavigation(
  options: ViewNavigationOptions
): ViewNavigation {
  const readSearch = options.search ?? readLocationSearch;
  const writeSearch = options.replaceSearch ?? replaceLocationSearch;

  let currentId: ViewId = DEFAULT_VIEW_ID;
  let currentView: MountedView | null = null;
  let switcher: ViewSwitcher | null = null;
  let mounts = 0;

  function mount(id: ViewId): void {
    // Single-mount invariant: tear the outgoing view down before building
    // the next one, so exactly one view exists over the shared world at any
    // moment. Two mounted views would each hold a clock subscription and
    // step the simulation twice per tick.
    currentView?.destroy();
    const view = options.factories[id]({
      ...options.context,
      firstMount: mounts === 0,
    });
    mounts += 1;
    currentId = id;
    currentView = view;
    switcher?.setActive(id);
    view.start();
    writeSearch(applyViewParam(readSearch(), id));
  }

  function switchTo(requestedViewId: string): void {
    const id = isViewId(requestedViewId) ? requestedViewId : DEFAULT_VIEW_ID;
    if (currentView !== null && id === currentId) {
      // Already mounted: normalize an odd ?view= spelling without remounting.
      writeSearch(applyViewParam(readSearch(), id));
      return;
    }
    mount(id);
  }

  return {
    start() {
      const id = resolveViewId(readSearch());
      if (options.renderSwitcher !== false) {
        switcher = createViewSwitcher({
          activeId: id,
          onSelect: (picked) => switchTo(picked),
        });
      }
      mount(id);
    },
    switchTo,
    currentViewId() {
      return currentId;
    },
  };
}
