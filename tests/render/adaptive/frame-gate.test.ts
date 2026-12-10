import { describe, it, expect } from "vitest";
import { RenderStateGate } from "../../../src/render/adaptive/index.js";
import { FixedTickClock, makeTickRate } from "../../../src/sim/clock/index.js";

/** Minimal citizen-mesh stand-in: what the sync pass writes to. */
interface FakeMesh {
  readonly position: { x: number; y: number; z: number };
}

/** Applies one sync pass over fake meshes: write final truth across. */
function runSyncPass(meshes: readonly FakeMesh[], value: number): void {
  for (const mesh of meshes) {
    mesh.position.x = value;
  }
}

describe("RenderStateGate", () => {
  it("asks for exactly one sync pass no matter how many ticks piled up", () => {
    const gate = new RenderStateGate();

    // A catching-up frame fires a burst of ticks between renders.
    expect(gate.recordTicks(60)).toBe(true);
    expect(gate.shouldSync()).toBe(true);

    // One pass collapses all 60 pending states into the final state.
    gate.markRendered();
    expect(gate.shouldSync()).toBe(false);

    const stats = gate.getStats();
    expect(stats.renderPasses).toBe(1);
    expect(stats.ticksObserved).toBe(60);
    expect(stats.skippedStates).toBe(59);
  });

  it("stays silent on idle frames where nothing moved", () => {
    const gate = new RenderStateGate();

    for (let frame = 0; frame < 10; frame += 1) {
      expect(gate.recordTicks(0)).toBe(false);
      expect(gate.shouldSync()).toBe(false);
    }
    expect(gate.getStats()).toEqual({
      ticksObserved: 0,
      renderPasses: 0,
      skippedStates: 0,
    });
  });

  it("accumulates batches recorded between two renders", () => {
    const gate = new RenderStateGate();

    expect(gate.recordTicks(2)).toBe(true);
    expect(gate.recordTicks(3)).toBe(true);
    gate.markRendered();

    const stats = gate.getStats();
    expect(stats.renderPasses).toBe(1);
    expect(stats.ticksObserved).toBe(5);
    expect(stats.skippedStates).toBe(4);
  });

  it("counts a single tick as one pass with nothing skipped", () => {
    const gate = new RenderStateGate();
    gate.recordTicks(1);
    gate.markRendered();
    expect(gate.getStats().skippedStates).toBe(0);
    expect(gate.getStats().renderPasses).toBe(1);
  });

  it("rejects impossible tick counts", () => {
    const gate = new RenderStateGate();
    expect(() => gate.recordTicks(-1)).toThrow(RangeError);
    expect(() => gate.recordTicks(1.5)).toThrow(RangeError);
  });

  it("drives a real clock through a high-speed burst with one rendered state", () => {
    // A fast simulation rate: one second of wall clock fires 600 ticks.
    const clock = new FixedTickClock(makeTickRate(600));
    clock.resume();
    const gate = new RenderStateGate();
    const meshes: FakeMesh[] = Array.from({ length: 120 }, (_, i) => ({
      position: { x: i, y: 0, z: 0 },
    }));
    let syncRuns = 0;

    // Frame 1: a long stall delivers the whole burst at once. The exact
    // tick count carries float-accumulation dust, so assert the shape.
    const fired = clock.update(1);
    expect(fired).toBeGreaterThan(590);
    if (gate.recordTicks(fired)) {
      syncRuns += 1;
      runSyncPass(meshes, 999); // The final state only, applied once.
      gate.markRendered();
    }
    expect(syncRuns).toBe(1);
    expect(meshes.every((mesh) => mesh.position.x === 999)).toBe(true);
    expect(gate.getStats().skippedStates).toBe(fired - 1);

    // Frame 2: paused clock — zero ticks, zero sync work.
    clock.pause();
    const idleFired = clock.update(0.5);
    expect(idleFired).toBe(0);
    expect(gate.recordTicks(idleFired)).toBe(false);
    expect(syncRuns).toBe(1);

    // Frame 3: resume — the next burst collapses into one more pass.
    clock.resume();
    const resumed = clock.update(0.25); // ~150 ticks
    if (gate.recordTicks(resumed)) {
      syncRuns += 1;
      gate.markRendered();
    }
    expect(resumed).toBeGreaterThan(0);
    expect(syncRuns).toBe(2);
    expect(gate.getStats().renderPasses).toBe(2);
    // Every observed tick beyond the first of each pass was skipped.
    const stats = gate.getStats();
    expect(stats.ticksObserved).toBe(fired + resumed);
    expect(stats.skippedStates).toBe(stats.ticksObserved - 2);
  });

  it("keeps the collapse cheap under sustained high-speed load", () => {
    // Measured like the city-scale suite: run a long high-speed session and
    // record the figures, asserting only a generous bound so slow hardware
    // still passes.
    const clock = new FixedTickClock(makeTickRate(600));
    clock.resume();
    const gate = new RenderStateGate();
    const source: FakeMesh[] = Array.from({ length: 120 }, (_, i) => ({
      position: { x: i, y: 0, z: 0 },
    }));
    const meshes: FakeMesh[] = source.map((m) => ({
      ...m,
      position: { ...m.position },
    }));

    const SESSION_SECONDS = 60; // 36,000 simulated ticks.
    const FRAME_SECONDS = 1 / 30;
    const start = performance.now();
    let elapsed = 0;
    while (elapsed < SESSION_SECONDS) {
      const fired = clock.update(FRAME_SECONDS);
      if (gate.recordTicks(fired)) {
        // The one sync pass per active frame: copy final truth across.
        for (let i = 0; i < meshes.length; i += 1) {
          meshes[i].position.x = source[i].position.x + elapsed;
        }
        gate.markRendered();
      }
      elapsed += FRAME_SECONDS;
    }
    const elapsedMs = performance.now() - start;
    const stats = gate.getStats();
    const msPerRenderPass = elapsedMs / Math.max(1, stats.renderPasses);
    console.info(
      `[frame-gate] high-speed session: ${String(stats.ticksObserved)} ticks ` +
        `collapsed into ${String(stats.renderPasses)} render passes ` +
        `(${String(stats.skippedStates)} states skipped), ` +
        `${msPerRenderPass.toFixed(4)} ms per pass, ${elapsedMs.toFixed(0)} ms total`
    );

    expect(stats.renderPasses).toBeLessThan(stats.ticksObserved);
    expect(stats.skippedStates).toBe(stats.ticksObserved - stats.renderPasses);
    expect(elapsedMs).toBeLessThan(10_000);
  }, 30_000);
});
