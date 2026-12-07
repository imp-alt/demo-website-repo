import { describe, it, expect } from "vitest";
import * as THREE from "three";
import {
  computeDayNightState,
  nightFactor,
  DayNightSystem,
} from "../../src/render/daynight/daynight.js";
import { setupLighting } from "../../src/render/lighting.js";
import { windowMaterial } from "../../src/render/materials.js";
import { lampMaterial } from "../../src/world/furniture/furniture-geometry.js";

describe("computeDayNightState", () => {
  it("puts the sun above the horizon at noon and below it at midnight", () => {
    const noon = computeDayNightState(12);
    const midnight = computeDayNightState(0);
    expect(noon.sunDirection.y).toBeGreaterThan(0.9);
    expect(midnight.sunDirection.y).toBeLessThan(-0.9);
  });

  it("has night factor 0 at noon and 1 at midnight", () => {
    expect(computeDayNightState(12).night).toBe(0);
    expect(computeDayNightState(0).night).toBe(1);
  });

  it("is continuous across the midnight boundary", () => {
    // A hair either side of midnight must differ only marginally.
    const before = computeDayNightState(23.99);
    const after = computeDayNightState(0.01);
    expect(Math.abs(after.night - before.night)).toBeLessThan(0.01);
    expect(before.sunDirection.distanceTo(after.sunDirection)).toBeLessThan(
      0.01
    );
  });

  it("is continuous across dawn and dusk", () => {
    for (const hour of [6, 18]) {
      const before = computeDayNightState(hour - 0.01);
      const after = computeDayNightState(hour + 0.01);
      // The sun crosses the horizon quickly, so the night factor moves the
      // most here; a smooth model changes it only ~0.02 per 0.02 h step,
      // versus a discontinuity that would jump far more.
      expect(Math.abs(after.night - before.night)).toBeLessThan(0.05);
      expect(before.sunDirection.distanceTo(after.sunDirection)).toBeLessThan(
        0.01
      );
      expect(
        Math.abs(after.skyColor.r - before.skyColor.r) +
          Math.abs(after.skyColor.g - before.skyColor.g) +
          Math.abs(after.skyColor.b - before.skyColor.b)
      ).toBeLessThan(0.05);
    }
  });

  it("keeps every value continuous over the full 24-hour cycle", () => {
    // Sampling densely: no adjacent sample may jump far in any channel.
    const steps = 2400; // one sample per 0.01 h
    let prev = computeDayNightState(0);
    for (let i = 1; i <= steps; i++) {
      const state = computeDayNightState((i / steps) * 24);
      const nightJump = Math.abs(state.night - prev.night);
      const intensityJump = Math.abs(state.sunIntensity - prev.sunIntensity);
      const dirJump = state.sunDirection.distanceTo(prev.sunDirection);
      expect(nightJump).toBeLessThan(0.01);
      expect(intensityJump).toBeLessThan(0.02);
      expect(dirJump).toBeLessThan(0.02);
      prev = state;
    }
  });

  it("scales window and lamp emissives with the night factor", () => {
    const day = computeDayNightState(12);
    const night = computeDayNightState(0);
    const dusk = computeDayNightState(18.5);
    expect(day.windowEmissive).toBe(0);
    expect(day.lampEmissive).toBe(0);
    expect(night.windowEmissive).toBeGreaterThan(0);
    expect(night.lampEmissive).toBeGreaterThan(0);
    // Monotonic with the night factor across the sampled cycle.
    let prevNight = -1;
    let prevWindow = -1;
    for (let h = 0; h < 24; h += 0.5) {
      const s = computeDayNightState(h);
      if (s.night >= prevNight) {
        // Night factor may plateau (full day / full night), but emissives
        // must never decrease while it does not.
        expect(s.windowEmissive).toBeGreaterThanOrEqual(prevWindow - 1e-9);
      }
      prevNight = s.night;
      prevWindow = s.windowEmissive;
    }
    // Dusk is partially lit: between full day and full night.
    expect(dusk.windowEmissive).toBeGreaterThan(0);
    expect(dusk.windowEmissive).toBeLessThan(night.windowEmissive);
  });
});

describe("nightFactor", () => {
  it("is 0 for high sun and 1 for deep night", () => {
    expect(nightFactor(1)).toBe(0);
    expect(nightFactor(-1)).toBe(1);
  });

  it("interpolates smoothly between the two extremes", () => {
    const mid = nightFactor(0);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });
});

describe("DayNightSystem", () => {
  function makeLights(): {
    scene: THREE.Scene;
    lights: ReturnType<typeof setupLighting>;
  } {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x87ceeb);
    return { scene, lights: setupLighting(scene) };
  }

  it("advances time of day by real seconds", () => {
    const system = new DayNightSystem({
      secondsPerDay: 120,
      startHour: 12,
    });
    // 30 s of a 120 s day = a quarter of a day = 6 hours.
    system.advance(30);
    expect(system.hour).toBeCloseTo(18, 6);
    system.advance(30);
    expect(system.hour).toBeCloseTo(0, 6);
  });

  it("wraps time of day into [0, 24)", () => {
    const system = new DayNightSystem({ secondsPerDay: 24, startHour: 23 });
    system.advance(5);
    expect(system.hour).toBeGreaterThanOrEqual(0);
    expect(system.hour).toBeLessThan(24);
  });

  it("rejects a non-positive day length", () => {
    expect(() => new DayNightSystem({ secondsPerDay: 0 })).toThrow(RangeError);
  });

  it("apply drives scene background, lights, and emissives", () => {
    const { scene, lights } = makeLights();
    const system = new DayNightSystem({ secondsPerDay: 120, startHour: 0 });
    system.apply(scene, lights);

    const night = system.getState();
    expect(scene.background).toBeInstanceOf(THREE.Color);
    expect((scene.background as THREE.Color).getHexString()).toBe(
      night.skyColor.getHexString()
    );
    expect(lights.directional.intensity).toBeCloseTo(night.sunIntensity, 6);
    expect(windowMaterial.emissiveIntensity).toBeCloseTo(
      night.windowEmissive,
      6
    );
    expect(lampMaterial.emissiveIntensity).toBeCloseTo(night.lampEmissive, 6);

    // At full night the emissives are on and the sun is faint.
    expect(windowMaterial.emissiveIntensity).toBeGreaterThan(0);
    expect(lampMaterial.emissiveIntensity).toBeGreaterThan(0);
    expect(lights.directional.intensity).toBeLessThan(0.5);

    // Fast-forward to noon: windows and lamps go dark, sun comes up.
    system.advance(60); // half a day -> noon
    system.apply(scene, lights);
    expect(windowMaterial.emissiveIntensity).toBe(0);
    expect(lampMaterial.emissiveIntensity).toBe(0);
    expect(lights.directional.intensity).toBeCloseTo(1, 6);
  });
});
