import { describe, expect, it } from "vitest";
import { FixedTickClock } from "../../src/sim/clock/index.js";
import { parseURL } from "../../src/persist/index.js";
import type { LiveWorld } from "../../src/sim/live-world.js";
import {
  createViewNavigation,
  type NavigationMountedView,
  type NavigationViewContext,
  type ViewRegistryEntry,
} from "../../src/views/navigation/index.js";

// The navigation controller is DOM-free by construction (search and URL
// rewriting are injected), so these tests run in the node vitest env over a
// sentinel world and stub view definitions — no browser, no real views.

/** A stand-in world: only the clock matters to the stub views below. */
function makeContext(clock: FixedTickClock): NavigationViewContext {
  return {
    world: { clock } as unknown as LiveWorld,
    seed: 7,
    population: 30,
    urlState: parseURL(""),
  };
}

interface StubRegistry {
  readonly registry: readonly ViewRegistryEntry[];
  /** Every lifecycle event, in order: mount:x / start:x / destroy:x. */
  readonly events: string[];
  /** The context each mount received, in mount order. */
  readonly mountedContexts: NavigationViewContext[];
}

/**
 * Builds a stub registry where every view records its lifecycle, the world
 * reference it was built over, and — when asked — subscribes to the shared
 * clock for its whole mounted life, exactly like a real driving view does.
 */
function stubRegistry(
  ids: readonly string[],
  opts?: { tickCounts?: Record<string, number> }
): StubRegistry {
  const events: string[] = [];
  const mountedContexts: NavigationViewContext[] = [];
  const tickCounts = opts?.tickCounts ?? {};

  const registry: ViewRegistryEntry[] = ids.map((id) => ({
    id,
    label: id,
    mount(context: NavigationViewContext): NavigationMountedView {
      events.push(`mount:${id}`);
      mountedContexts.push(context);
      let unsubscribe: (() => void) | null = null;
      if (opts?.tickCounts !== undefined && !(id in tickCounts)) {
        tickCounts[id] = 0;
      }
      if (opts?.tickCounts !== undefined) {
        unsubscribe = context.world.clock.onTick(() => {
          tickCounts[id] += 1;
        });
      }
      return {
        start() {
          events.push(`start:${id}`);
        },
        destroy() {
          events.push(`destroy:${id}`);
          unsubscribe?.();
          unsubscribe = null;
        },
      };
    },
  }));

  return { registry, events, mountedContexts };
}

describe("view navigation", () => {
  it("mounts the view named by ?view= over the shared world", () => {
    const stub = stubRegistry(["live", "economic"]);
    const rewritten: string[] = [];
    const nav = createViewNavigation({
      context: makeContext(new FixedTickClock(10)),
      search: "?view=economic&seed=7",
      rewriteSearch: (search) => rewritten.push(search),
      registry: stub.registry,
    });

    expect(nav.activeViewId).toBe("economic");
    expect(stub.events).toEqual(["mount:economic", "start:economic"]);
    // The one shared world instance reaches the view unchanged.
    expect(stub.mountedContexts[0]?.world).toBeDefined();
    expect(rewritten).toEqual(["view=economic&seed=7"]);
    nav.stop();
  });

  it("falls back to the default view for unknown or missing ids and normalizes the URL", () => {
    const stub = stubRegistry(["live", "observatory"]);
    const rewritten: string[] = [];
    const nav = createViewNavigation({
      context: makeContext(new FixedTickClock(10)),
      search: "?view=bogus&seed=3",
      rewriteSearch: (search) => rewritten.push(search),
      registry: stub.registry,
    });

    expect(nav.activeViewId).toBe("live");
    // The address bar names the view actually mounted: no view param for the
    // default, every other parameter preserved.
    expect(rewritten).toEqual(["seed=3"]);

    const plain = createViewNavigation({
      context: makeContext(new FixedTickClock(10)),
      search: "",
      rewriteSearch: () => undefined,
      registry: stub.registry,
    });
    expect(plain.activeViewId).toBe("live");
    plain.stop();
    nav.stop();
  });

  it("keeps exactly one view alive across repeated switches, each over the identical world", () => {
    const stub = stubRegistry(["a", "b", "c"]);
    const nav = createViewNavigation({
      context: makeContext(new FixedTickClock(10)),
      search: "?view=a",
      rewriteSearch: () => undefined,
      registry: stub.registry,
    });

    for (const id of ["b", "c", "a", "b"]) {
      nav.select(id);
    }
    nav.stop();

    // Walk the lifecycle log: at no point may two views be alive at once,
    // and every new view mounts only after the previous one was destroyed.
    const alive = new Set<string>();
    for (const event of stub.events) {
      const [action, id] = event.split(":") as [string, string];
      if (action === "mount") {
        expect(alive.size, `two views alive before mounting ${id}`).toBe(0);
        alive.add(id);
      } else if (action === "destroy") {
        expect(alive.has(id), `destroying ${id} while not mounted`).toBe(true);
        alive.delete(id);
      }
    }
    expect(alive.size).toBe(0); // stop() tore the last view down
    expect(nav.activeViewId).toBeNull();

    // Every mount — including all four switches — saw the same world object.
    const worlds = stub.mountedContexts.map((context) => context.world);
    expect(worlds.length).toBe(5);
    for (const world of worlds) {
      expect(world).toBe(worlds[0]);
    }
  });

  it("keeps the clock ticking with exactly one active subscriber after a switch", () => {
    const clock = new FixedTickClock(10);
    const tickCounts: Record<string, number> = {};
    const stub = stubRegistry(["driver-a", "driver-b"], { tickCounts });
    const nav = createViewNavigation({
      context: makeContext(clock),
      search: "?view=driver-a",
      rewriteSearch: () => undefined,
      registry: stub.registry,
    });

    clock.resume();
    clock.update(0.5); // ~5 ticks at 10 Hz
    expect(tickCounts["driver-a"]).toBeGreaterThan(0);

    const ticksAtSwitch = clock.currentTick;
    nav.select("driver-b");
    expect(stub.events).toContain("destroy:driver-a");
    const aCountAtSwitch = tickCounts["driver-a"] ?? 0;

    clock.update(0.5);
    expect(clock.currentTick).toBeGreaterThan(ticksAtSwitch);
    // The incoming view keeps stepping the world...
    expect(tickCounts["driver-b"]).toBeGreaterThan(0);
    // ...and the outgoing view's subscription is gone: a leaked handler would
    // keep counting, which is how a second stepper reveals itself.
    expect(tickCounts["driver-a"]).toBe(aCountAtSwitch);

    nav.stop();
  });

  it("preserves non-view parameters when rewriting the URL on switch", () => {
    const stub = stubRegistry(["a", "b", "live"]);
    const rewritten: string[] = [];
    const nav = createViewNavigation({
      context: makeContext(new FixedTickClock(10)),
      search: "?view=a&seed=7&population=30",
      rewriteSearch: (search) => rewritten.push(search),
      registry: stub.registry,
    });

    nav.select("b");
    nav.select("live");
    nav.stop();

    // The boot normalization lands first (the id was already canonical),
    // then each switch rewrites while preserving every other parameter; the
    // default view drops `view` entirely.
    expect(rewritten).toEqual([
      "view=a&seed=7&population=30",
      "view=b&seed=7&population=30",
      "seed=7&population=30",
    ]);
  });
});
