import { describe, it, expect } from "vitest";
import * as THREE from "three";
import {
  computeAtmosphereState,
  renderPathForLevel,
  MIN_FOG_DENSITY,
  MAX_FOG_DENSITY,
  DEFAULT_FOG_DENSITY,
} from "../../src/render/atmosphere/parameters.js";
import { AtmosphereSystem } from "../../src/render/atmosphere/atmosphere.js";
import { computeDayNightState } from "../../src/render/daynight/daynight.js";

/** Total absolute channel difference between two colours, 0..3. */
function colorDelta(a: THREE.Color, b: THREE.Color): number {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
}

describe("computeAtmosphereState", () => {
  it("tracks the day/night sky colour continuously over a full day", () => {
    // Sampling densely: adjacent frames' fog must differ only marginally so
    // dawn, dusk, and midnight produce no visible fog pop.
    const steps = 2400; // one sample per 0.01 h
    let prev = computeAtmosphereState(
      computeDayNightState(0).skyColor,
      computeDayNightState(0).night
    );
    for (let i = 1; i <= steps; i++) {
      const state = computeDayNightState((i / steps) * 24);
      const current = computeAtmosphereState(state.skyColor, state.night);
      // The sky crosses dawn/dusk fastest here, so the fog moves the most;
      // a smooth model changes only ~0.06 per 0.01 h step, versus a
      // discontinuity that would jump far more.
      expect(colorDelta(current.fogColor, prev.fogColor)).toBeLessThan(0.1);
      expect(current.fogDensity).toBe(prev.fogDensity);
      prev = current;
    }
  });

  it("keeps the fog colour a bounded tint of the sky, never a wall", () => {
    // The haze may move the colour partway toward the horizon tone, but the
    // fog must stay close enough to the sky that distant buildings read as
    // depth rather than disappearing behind an opaque layer.
    for (let hour = 0; hour < 24; hour += 0.25) {
      const state = computeDayNightState(hour);
      const fog = computeAtmosphereState(state.skyColor, state.night);
      expect(colorDelta(fog.fogColor, state.skyColor)).toBeLessThan(0.5);
    }
  });

  it("keeps density positive and within the obscured-city bounds", () => {
    const state = computeAtmosphereState(new THREE.Color(0x87ceeb), 0);
    expect(state.fogDensity).toBeGreaterThan(0);
    expect(state.fogDensity).toBeGreaterThanOrEqual(MIN_FOG_DENSITY);
    expect(state.fogDensity).toBeLessThanOrEqual(MAX_FOG_DENSITY);
    expect(DEFAULT_FOG_DENSITY).toBeGreaterThanOrEqual(MIN_FOG_DENSITY);
    expect(DEFAULT_FOG_DENSITY).toBeLessThanOrEqual(MAX_FOG_DENSITY);
  });

  it("clamps out-of-range densities into the legal band", () => {
    const sky = new THREE.Color(0x87ceeb);
    expect(
      computeAtmosphereState(sky, 0, { fogDensity: 99 }).fogDensity
    ).toBeLessThanOrEqual(MAX_FOG_DENSITY);
    expect(
      computeAtmosphereState(sky, 0, { fogDensity: -1 }).fogDensity
    ).toBeGreaterThanOrEqual(MIN_FOG_DENSITY);
    expect(
      computeAtmosphereState(sky, Number.NaN, { fogDensity: Number.NaN })
        .fogDensity
    ).toBe(DEFAULT_FOG_DENSITY);
  });
});

describe("renderPathForLevel", () => {
  it("draws through the post chain only at full detail", () => {
    expect(renderPathForLevel("full")).toBe("composer");
  });

  it("degrades reduced and minimal levels to plain rendering", () => {
    expect(renderPathForLevel("reduced")).toBe("plain");
    expect(renderPathForLevel("minimal")).toBe("plain");
  });
});

describe("AtmosphereSystem", () => {
  /** A renderer stub that records direct renders; GL is unavailable here. */
  function createStubRenderer() {
    const calls: Array<{ scene: THREE.Scene; camera: THREE.Camera }> = [];
    const stub = {
      render(scene: THREE.Scene, camera: THREE.Camera): void {
        calls.push({ scene, camera });
      },
    };
    return {
      stub: stub as unknown as THREE.WebGLRenderer,
      calls,
    };
  }

  it("writes fog parameters onto the scene when applied", () => {
    const { stub } = createStubRenderer();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x87ceeb);
    const camera = new THREE.PerspectiveCamera();
    const system = new AtmosphereSystem({ renderer: stub, scene, camera });

    const state = computeDayNightState(20); // evening: dusk-tinted sky
    system.apply(state);

    const expected = computeAtmosphereState(state.skyColor, state.night);
    expect(scene.fog).toBeInstanceOf(THREE.FogExp2);
    const fog = scene.fog as THREE.FogExp2;
    expect(fog.color.equals(expected.fogColor)).toBe(true);
    expect(fog.density).toBe(expected.fogDensity);
  });

  it("falls back to plain rendering when the GL context cannot host the chain", () => {
    const { stub, calls } = createStubRenderer();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const system = new AtmosphereSystem({ renderer: stub, scene, camera });

    // The stub lacks the renderer API the composer needs, so building the
    // post chain fails and the system must degrade instead of throwing.
    expect(() => system.render()).not.toThrow();
    expect(calls.length).toBe(1);
    expect(calls[0].scene).toBe(scene);
    expect(calls[0].camera).toBe(camera);
  });

  it("drops the chain at reduced level and draws plain", () => {
    const { stub, calls } = createStubRenderer();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const system = new AtmosphereSystem({
      renderer: stub,
      scene,
      camera,
      initialLevel: "minimal",
    });

    system.setAdaptiveLevel("reduced");
    expect(system.adaptiveLevel).toBe("reduced");
    system.render();
    expect(calls.length).toBe(1);

    // Returning to full detail rebuilds the chain; with the stub it breaks
    // again, so frames still draw plain rather than failing.
    system.setAdaptiveLevel("full");
    expect(() => system.render()).not.toThrow();
    expect(calls.length).toBe(2);
  });

  it("resizes without error whether or not the chain exists", () => {
    const { stub } = createStubRenderer();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const system = new AtmosphereSystem({ renderer: stub, scene, camera });
    expect(() => system.resize()).not.toThrow();
    system.setAdaptiveLevel("minimal");
    expect(() => system.resize()).not.toThrow();
  });
});
