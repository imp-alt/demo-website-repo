import { describe, it, expect, beforeEach } from "vitest";
import { save, load, clear } from "../../src/persist/localstorage.js";
import { encodeURL, parseURL } from "../../src/persist/urlstate.js";
import { createScaleCityWorld } from "../../src/sim/population.js";
import {
  applyParams,
  buildWorldSnapshot,
  clearWorldParams,
  MAX_POPULATION,
  MIN_POPULATION,
  parsePopulationInput,
  parseSeedInput,
} from "../../src/ui/persistence/index.js";
import type { WorldSnapshot } from "../../src/persist/types.js";

// The test environment is node, so localStorage gets a minimal in-memory
// stand-in with the same surface src/persist relies on.
class MemoryStorage {
  private readonly entries = new Map<string, string>();

  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.entries.set(key, value);
  }

  removeItem(key: string): void {
    this.entries.delete(key);
  }
}

const storage = new MemoryStorage();
(globalThis as { localStorage?: unknown }).localStorage = storage;

function sampleSnapshot(): WorldSnapshot {
  const world = createScaleCityWorld({ seed: 7, population: 8 });
  return buildWorldSnapshot({
    seed: world.seed,
    cameraPosition: { x: 10, y: 20, z: 30 },
    cameraTarget: { x: 1, y: 2, z: 3 },
    config: { seed: world.seed, speed: 2, paused: true },
    buildings: world.buildings,
    citizens: world.citizens,
    navGraph: world.navGraph,
  });
}

describe("persistence round-trip", () => {
  beforeEach(() => {
    clear();
  });

  it("saves a world, loads it back, and clears it", () => {
    const snapshot = sampleSnapshot();
    expect(save(snapshot)).toBe(true);

    const restored = load();
    expect(restored).not.toBeNull();
    expect(restored?.version).toBe(snapshot.version);
    expect(restored?.seed).toBe(7);
    expect(restored?.citizens).toHaveLength(8);
    expect(restored?.buildings).toHaveLength(snapshot.buildings.length);
    expect(restored?.navGraph.nodes.length).toBe(
      snapshot.navGraph.nodes.length
    );
    expect(restored?.camera.position).toEqual({ x: 10, y: 20, z: 30 });
    expect(restored?.config).toEqual({ seed: 7, speed: 2, paused: true });

    clear();
    expect(load()).toBeNull();
  });

  it("reports no saved world when nothing was stored", () => {
    expect(load()).toBeNull();
  });
});

describe("buildWorldSnapshot", () => {
  it("captures the live world's entities, seed, camera, and config", () => {
    const world = createScaleCityWorld({ seed: 99, population: 5 });
    const snapshot = buildWorldSnapshot({
      seed: world.seed,
      cameraPosition: { x: -4, y: 0, z: 6 },
      cameraTarget: { x: 0, y: 0, z: 0 },
      config: { seed: world.seed, speed: 1, paused: false },
      buildings: world.buildings,
      citizens: world.citizens,
      navGraph: world.navGraph,
    });

    expect(snapshot.version).toBe(1);
    expect(snapshot.seed).toBe(99);
    expect(snapshot.citizens).toHaveLength(5);
    expect(snapshot.buildings.length).toBeGreaterThan(0);
    expect(snapshot.navGraph.nodes.length).toBeGreaterThan(0);
    expect(snapshot.camera.position).toEqual({ x: -4, y: 0, z: 6 });
    expect(snapshot.config).toEqual({ seed: 99, speed: 1, paused: false });
  });
});

describe("URL state", () => {
  it("round-trips population through encode and parse", () => {
    const query = encodeURL({
      seed: 42,
      population: 250,
      cameraPosition: null,
      cameraTarget: null,
      speed: 2,
      paused: false,
    });
    expect(query).toContain("population=250");

    const parsed = parseURL(`?${query}`);
    expect(parsed.population).toBe(250);
    expect(parsed.seed).toBe(42);
    expect(parsed.speed).toBe(2);
    expect(parsed.paused).toBe(false);
  });

  it("leaves population null when the parameter is absent or malformed", () => {
    expect(parseURL("?seed=5").population).toBeNull();
    expect(parseURL("?population=abc").population).toBeNull();
  });
});

describe("input validation", () => {
  it("accepts populations within the supported range", () => {
    expect(parsePopulationInput(String(MIN_POPULATION))).toEqual({
      ok: true,
      value: MIN_POPULATION,
    });
    expect(parsePopulationInput(String(MAX_POPULATION))).toEqual({
      ok: true,
      value: MAX_POPULATION,
    });
  });

  it("refuses out-of-range or fractional populations with a visible reason", () => {
    const zero = parsePopulationInput("0");
    expect(zero.ok).toBe(false);
    if (!zero.ok) {
      expect(zero.reason).toContain("between");
    }
    const tooMany = parsePopulationInput(String(MAX_POPULATION + 1));
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) {
      expect(tooMany.reason).toContain(String(MAX_POPULATION));
    }
    expect(parsePopulationInput("12.5").ok).toBe(false);
    expect(parsePopulationInput("").ok).toBe(false);
  });

  it("refuses seeds that are not positive whole numbers", () => {
    expect(parseSeedInput("424242")).toEqual({ ok: true, value: 424242 });
    expect(parseSeedInput("0").ok).toBe(false);
    expect(parseSeedInput("-3").ok).toBe(false);
    expect(parseSeedInput("1.5").ok).toBe(false);
  });
});

describe("navigation parameter patches", () => {
  it("applies overrides while preserving unrelated params", () => {
    const search = "perf=1&seed=5&population=10";
    const next = applyParams(search, { seed: "6" });
    expect(next).toContain("perf=1");
    expect(next).toContain("seed=6");
    expect(next).toContain("population=10");
  });

  it("clears world-state params but keeps everything else", () => {
    const search =
      "perf=1&seed=5&population=10&speed=2&paused=1&cx=1&cy=2&cz=3&tx=4&ty=5&tz=6";
    const cleared = clearWorldParams(search);
    expect(cleared).toBe("perf=1");
  });
});
