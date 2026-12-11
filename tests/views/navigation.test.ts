import { describe, expect, it } from "vitest";
import { createViewNavigation } from "../../src/views/navigation/controller.js";
import {
  DEFAULT_VIEW_ID,
  VIEW_ORDER,
  type ViewFactory,
  type ViewId,
} from "../../src/views/navigation/types.js";

// The navigation controller must stay DOM-free so these behaviour tests run
// under the repo's node-env vitest: view factories and the address bar are
// injected seams, and the shared world is a sentinel object whose identity
// every factory must receive unchanged.

const sentinelWorld = { marker: "the-one-shared-world" };

interface LifecycleEvent {
  readonly kind: "construct" | "start" | "destroy";
  readonly id: ViewId;
  readonly world: unknown;
}

interface StubHarness {
  readonly events: LifecycleEvent[];
  readonly aliveIds: Set<string>;
  readonly maxAlive: () => number;
  readonly factories: Readonly<Record<ViewId, ViewFactory>>;
}

function stubFactories(): StubHarness {
  const events: LifecycleEvent[] = [];
  const aliveIds = new Set<string>();
  let maxAlive = 0;
  const factories = {} as Record<ViewId, ViewFactory>;
  for (const id of VIEW_ORDER) {
    factories[id] = (context) => {
      events.push({ kind: "construct", id, world: context.world });
      aliveIds.add(id);
      maxAlive = Math.max(maxAlive, aliveIds.size);
      return {
        start() {
          events.push({ kind: "start", id, world: context.world });
        },
        destroy() {
          events.push({ kind: "destroy", id, world: context.world });
          aliveIds.delete(id);
        },
      };
    };
  }
  return {
    events,
    aliveIds,
    maxAlive: () => maxAlive,
    factories,
  };
}

interface SearchSeam {
  readonly search: () => string;
  readonly replaceSearch: (search: string) => void;
  readonly value: () => string;
}

function searchSeam(initial: string): SearchSeam {
  let search = initial;
  return {
    search: () => search,
    replaceSearch: (next: string) => {
      search = next;
    },
    value: () => search,
  };
}

function harnessFor(initialSearch: string): {
  readonly stub: StubHarness;
  readonly seam: SearchSeam;
  readonly navigation: ReturnType<typeof createViewNavigation>;
} {
  const stub = stubFactories();
  const seam = searchSeam(initialSearch);
  const navigation = createViewNavigation({
    context: {
      world: sentinelWorld as never,
      seed: 424242,
      population: 1000,
    },
    factories: stub.factories,
    search: seam.search,
    replaceSearch: seam.replaceSearch,
    renderSwitcher: false,
  });
  return { stub, seam, navigation };
}

describe("view navigation", () => {
  it("mounts and starts the view named by ?view=", () => {
    const { stub, seam, navigation } = harnessFor("?view=economic&seed=7");
    navigation.start();

    expect(navigation.currentViewId()).toBe("economic");
    expect(stub.events).toEqual([
      { kind: "construct", id: "economic", world: sentinelWorld },
      { kind: "start", id: "economic", world: sentinelWorld },
    ]);
    expect(seam.value()).toBe("seed=7&view=economic");
  });

  it("falls back to Live City for missing or unknown ids and normalizes the URL", () => {
    const missing = harnessFor("seed=3");
    missing.navigation.start();
    expect(missing.navigation.currentViewId()).toBe(DEFAULT_VIEW_ID);
    expect(missing.seam.value()).toBe("seed=3");

    const unknown = harnessFor("?view=nope&seed=3");
    unknown.navigation.start();
    expect(unknown.navigation.currentViewId()).toBe(DEFAULT_VIEW_ID);
    expect(unknown.seam.value()).toBe("seed=3");

    // The default spelled out explicitly is dropped from the shareable URL.
    const explicit = harnessFor("?view=live&seed=3");
    explicit.navigation.start();
    expect(explicit.seam.value()).toBe("seed=3");
  });

  it("keeps exactly one view alive across switches, over the identical world", () => {
    const { stub, navigation } = harnessFor("");
    navigation.start();
    navigation.switchTo("city-chronicle");
    navigation.switchTo("transportation");
    navigation.switchTo("live");

    // Never two views at once: the outgoing view is destroyed before the
    // incoming one is constructed.
    expect(stub.maxAlive()).toBe(1);
    expect([...stub.aliveIds]).toEqual(["live"]);
    for (const event of stub.events) {
      expect(event.world).toBe(sentinelWorld);
    }
    const kinds = stub.events.map((event) => `${event.kind}:${event.id}`);
    expect(kinds).toEqual([
      "construct:live",
      "start:live",
      "destroy:live",
      "construct:city-chronicle",
      "start:city-chronicle",
      "destroy:city-chronicle",
      "construct:transportation",
      "start:transportation",
      "destroy:transportation",
      "construct:live",
      "start:live",
    ]);
    expect(navigation.currentViewId()).toBe("live");
  });

  it("falls back to Live City when switching to an unknown id mid-session", () => {
    const { stub, navigation } = harnessFor("?view=economic");
    navigation.start();
    navigation.switchTo("bogus");

    expect(navigation.currentViewId()).toBe(DEFAULT_VIEW_ID);
    expect(stub.aliveIds.size).toBe(1);
    const kinds = stub.events.map((event) => `${event.kind}:${event.id}`);
    expect(kinds).toEqual([
      "construct:economic",
      "start:economic",
      "destroy:economic",
      "construct:live",
      "start:live",
    ]);
  });

  it("rewrites ?view= without touching any other parameter", () => {
    const { seam, navigation } = harnessFor(
      "?seed=424242&population=120&paused=1&speed=2"
    );
    navigation.start();
    navigation.switchTo("municipal-services");

    let params = new URLSearchParams(seam.value());
    expect(params.get("view")).toBe("municipal-services");
    expect(params.get("seed")).toBe("424242");
    expect(params.get("population")).toBe("120");
    expect(params.get("paused")).toBe("1");
    expect(params.get("speed")).toBe("2");

    navigation.switchTo(DEFAULT_VIEW_ID);
    params = new URLSearchParams(seam.value());
    expect(params.get("view")).toBeNull();
    expect(params.get("seed")).toBe("424242");
    expect(params.get("population")).toBe("120");
    expect(params.get("paused")).toBe("1");
    expect(params.get("speed")).toBe("2");
  });

  it("does not remount the view that is already showing", () => {
    const { stub, navigation } = harnessFor("?view=scenarios");
    navigation.start();
    navigation.switchTo("scenarios");

    expect(
      stub.events.filter((event) => event.kind === "construct")
    ).toHaveLength(1);
    expect(stub.events.some((event) => event.kind === "destroy")).toBe(false);
  });
});
